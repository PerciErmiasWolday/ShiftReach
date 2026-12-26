"""What matters once nobody is watching: refreshes, limits, headers and serving the pages."""

import re
import sqlite3
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from email.utils import format_datetime
from pathlib import Path
from threading import Event
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import db, ingest, main
from app.ingest import FeedError, active_feed, refresh
from app.synthetic import write_feed
from app.web import MOST_BYTES, Guard, SinglePageApp

URL = "https://agency.example/feed.zip"


class Agency:
    """A stand-in for the agency's web server."""

    def __init__(self, folder: Path) -> None:
        self.changed: datetime | None = datetime(2026, 1, 1, tzinfo=UTC)
        self.downloads = 0
        write_feed(folder / "agency.zip")
        self.feed = (folder / "agency.zip").read_bytes()

    def head(self, url: str, **_: Any) -> httpx.Response:
        headers = {"last-modified": format_datetime(self.changed)} if self.changed else {}
        return httpx.Response(200, headers=headers, request=httpx.Request("HEAD", url))

    def download(self, _: str, destination: Path) -> None:
        self.downloads += 1
        destination.write_bytes(self.feed)


@pytest.fixture
def agency(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Agency:
    fake = Agency(tmp_path)
    monkeypatch.setattr(httpx, "head", fake.head)
    monkeypatch.setattr(ingest, "download", fake.download)
    return fake


@pytest.fixture
def today_is_covered(monkeypatch: pytest.MonkeyPatch, synthetic_db: Path) -> None:
    feed = active_feed(synthetic_db)
    assert feed
    noon = datetime.fromisoformat(feed["valid_from"] + "T12:00:00+00:00") + timedelta(days=1)

    class Clock(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> Any:
            return noon.astimezone(tz)

    monkeypatch.setattr(ingest, "datetime", Clock)


@pytest.mark.usefixtures("today_is_covered")
def test_refresh_downloads_only_when_the_agency_has_published(
    agency: Agency, tmp_path: Path
) -> None:
    target = tmp_path / "schedule.sqlite3"
    assert refresh(target, URL) and agency.downloads == 1  # nothing loaded yet
    assert not refresh(target, URL) and agency.downloads == 1  # nothing new
    agency.changed = datetime(2099, 1, 1, tzinfo=UTC)
    assert refresh(target, URL) and agency.downloads == 2
    agency.changed = None  # the server does not say
    assert refresh(target, URL) and agency.downloads == 3


@pytest.mark.usefixtures("today_is_covered")
@pytest.mark.parametrize("where", [0, 30_000])
def test_refresh_replaces_a_damaged_schedule(agency: Agency, tmp_path: Path, where: int) -> None:
    target = tmp_path / "schedule.sqlite3"
    refresh(target, URL)
    with target.open("r+b") as file:  # as a full disk or a failing one might leave it
        file.seek(where)
        file.write(b"x" * 20_000)
    assert active_feed(target) is None
    assert refresh(target, URL) and agency.downloads == 2
    assert active_feed(target)


@pytest.mark.usefixtures("today_is_covered")
def test_refresh_refuses_a_feed_that_lost_most_of_its_trips(agency: Agency, tmp_path: Path) -> None:
    target = tmp_path / "schedule.sqlite3"
    refresh(target, URL)
    with sqlite3.connect(target) as conn:
        conn.execute("UPDATE feed SET trip_count = trip_count * 3, retrieved_at = '2000-01-01T00Z'")
    conn.close()
    before = target.read_bytes()
    with pytest.raises(FeedError, match="down from"):
        refresh(target, URL)
    assert target.read_bytes() == before


def test_refresh_refuses_a_feed_that_does_not_cover_today(
    agency: Agency, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    class Later(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> Any:
            return datetime(2090, 1, 1, tzinfo=tz)

    monkeypatch.setattr(ingest, "datetime", Later)
    with pytest.raises(FeedError, match="not today"):
        refresh(tmp_path / "schedule.sqlite3", URL)
    assert not (tmp_path / "schedule.sqlite3").exists()


def test_a_running_server_picks_up_a_new_file(
    synthetic_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    loads = []
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    monkeypatch.setattr(main, "load_timetables", lambda: loads.append(1))

    class Clock(Event):
        turns = 0

        def wait(self, timeout: float | None = None) -> bool:
            self.turns += 1
            if self.turns == 2:
                (tmp_path / "schedule.sqlite3").write_bytes(synthetic_db.read_bytes())
            return self.turns == 4

    main.keep_timetables_loaded(Clock())
    assert len(loads) == 1  # once when the file appeared, not on every look


# ---- protections


def test_replies_carry_security_headers_and_are_not_cached() -> None:
    reply = TestClient(main.app).post("/api/v1/schedule/analyze", json={})
    assert reply.status_code == 422
    assert reply.headers["cache-control"] == "no-store"
    assert reply.headers["x-content-type-options"] == "nosniff"


def test_huge_requests_are_refused_unread() -> None:
    client = TestClient(main.app)
    path = "/api/v1/schedule/analyze"
    big = client.post(path, content=b"x", headers={"content-length": str(MOST_BYTES + 1)})
    assert (big.status_code, big.json()["code"]) == (413, "TOO_LARGE")
    assert client.post(path, content=iter([b"x"])).status_code == 413  # size not given


def test_a_crash_shows_no_details(monkeypatch: pytest.MonkeyPatch) -> None:
    def crash(*_: Any) -> None:
        raise RuntimeError("12 Secret Street")

    monkeypatch.setattr("app.planner.api.work_out", crash)
    client = TestClient(main.app, raise_server_exceptions=False)
    reply = client.post("/api/v1/schedule/analyze", json={"plan": {}, "start": "2027-01-04"})
    assert (reply.status_code, reply.json()["code"]) == (500, "INTERNAL")
    assert "Secret" not in reply.text


# ---- the pages


@pytest.fixture
def site(tmp_path: Path) -> Iterator[TestClient]:
    (tmp_path / "web" / "assets").mkdir(parents=True)
    (tmp_path / "web" / "index.html").write_text("<p>ShiftRun</p>")
    (tmp_path / "web" / "assets" / "a-1.js").write_text("1")
    (tmp_path / "secret.txt").write_text("secret")
    app = FastAPI()
    app.add_middleware(Guard)
    app.mount("/", SinglePageApp(directory=tmp_path / "web"))
    yield TestClient(app)


@pytest.mark.parametrize("path", ["/", "/schedule", "/what-if"])
def test_every_page_address_works_when_opened_directly(site: TestClient, path: str) -> None:
    reply = site.get(path)
    assert reply.status_code == 200 and "ShiftRun" in reply.text
    assert reply.headers["cache-control"] == "no-cache"
    assert "frame-ancestors 'none'" in reply.headers["content-security-policy"]


def test_files_and_missing_files(site: TestClient) -> None:
    assert "immutable" in site.get("/assets/a-1.js").headers["cache-control"]
    for path in ("/assets/gone.js", "/api/v1/nothing", "/..%2fsecret.txt", "/%2e%2e/secret.txt"):
        assert site.get(path).status_code == 404, path


# ---- settings


def test_every_setting_is_in_the_examples_and_no_secret_reaches_the_pages() -> None:
    root = Path(__file__).parents[2]

    def names(*files: Path) -> set[str]:
        pattern = r"\b(?:SHIFTREACH_[A-Z_]*[A-Z]|SHIFTRUN_DOMAIN|VITE_[A-Z_]*[A-Z]|REFRESH_HOURS)\b"
        return {name for f in files for name in re.findall(pattern, f.read_text())}

    pages = names(*(f for f in (root / "frontend/src").rglob("*.ts*") if "test" not in f.parts))
    # sync/settings.py puts these four together from pieces.
    server = {
        f"SHIFTREACH_{p}_CLIENT_{x}" for p in ("GOOGLE", "MICROSOFT") for x in ("ID", "SECRET")
    }
    server |= names(*(root / "backend/app").rglob("*.py"), root / "deploy/start-single.sh")
    server = {n for n in server if not n.endswith("_CLIENT")}
    everything = names(root / ".env.example")
    assert pages == names(root / "frontend/.env.example")
    assert pages | server | {"SHIFTRUN_DOMAIN"} == everything
    assert not [n for n in pages if re.search("SECRET|KEY|TOKEN|PASSWORD", n)]
