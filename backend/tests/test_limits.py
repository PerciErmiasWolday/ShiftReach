"""Rate, size and time limits, schedule freshness, and settings from the environment."""

import asyncio
import itertools
import json
import time
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from starlette.types import Receive, Scope, Send

from app import VERSION, db, freshness, ingest, limits, main
from app.errors import AppError
from app.freshness import LastLook, concerns, read_note, write_note
from app.limits import Allowance, Limits, check_time, setting, visitor_of

ANALYZE = "/api/v1/schedule/analyze"
client = TestClient(main.app)


# ---- per visitor


def test_allowance_refills_steadily_and_is_separate_for_each_visitor() -> None:
    allowance = Allowance(60)
    assert [allowance.wait_for("a", 0) for _ in range(60)] == [0] * 60
    assert allowance.wait_for("a", 0) == pytest.approx(1)
    assert allowance.wait_for("b", 0) == 0
    assert allowance.wait_for("a", 1) == 0
    assert allowance.wait_for("a", 1) > 0


def test_visitors_are_forgotten(monkeypatch: pytest.MonkeyPatch) -> None:
    allowance = Allowance(60)
    for n in range(10):
        allowance.wait_for(str(n), 0)
    for _ in range(10):
        allowance.wait_for("later", 100)
    assert list(allowance.buckets) == ["later"]
    monkeypatch.setattr(limits, "MOST_VISITORS", 5)
    for n in range(50):
        allowance.wait_for(f"x{n}", 100)
    assert len(allowance.buckets) <= 6


def scope(address: str, *headers: tuple[bytes, bytes]) -> Scope:
    return {"type": "http", "client": (address, 1), "headers": list(headers)}


def test_who_the_visitor_is() -> None:
    forged = (b"x-forwarded-for", b"1.1.1.1, 2.2.2.2")
    assert visitor_of(scope("9.9.9.9", forged), None) == "9.9.9.9"  # not trusted unless asked
    assert visitor_of(scope("9.9.9.9", forged), "X-Forwarded-For") == "2.2.2.2"  # the proxy's own
    assert visitor_of(scope("9.9.9.9"), "X-Forwarded-For") == "9.9.9.9"
    assert visitor_of(scope("x", (b"x-forwarded-for", b"<junk>")), "X-Forwarded-For") == "unknown"
    one, two = scope("2001:db8:1:2::1"), scope("2001:db8:1:2:ffff::9")
    assert visitor_of(one, None) == visitor_of(two, None) == "2001:db8:1:2::/64"


# ---- the middleware, around a small app


def wrapped(app: Any, **change: Any) -> httpx.AsyncClient:
    options: dict[str, Any] = {"per_minute": 100, "at_once": 1, "seconds": 5, "header": None}
    guarded = Limits(app, **options | change)
    return httpx.AsyncClient(transport=httpx.ASGITransport(guarded), base_url="http://test")


async def answer(scope: Scope, receive: Receive, send: Send) -> None:
    body = (await receive()).get("body", b"")
    await send({"type": "http.response.start", "status": 200, "headers": []})
    await send({"type": "http.response.body", "body": body})


def test_too_many_requests_get_a_plain_answer_and_a_time_to_wait() -> None:
    async def go() -> None:
        async with wrapped(answer, per_minute=10) as visitor:
            codes = [(await visitor.get("/api/v1/x")).status_code for _ in range(12)]
            assert codes == [200] * 10 + [429] * 2
            refused = await visitor.post("/api/v1/x", json={})
            assert refused.json()["code"] == "TOO_MANY_REQUESTS"
            assert 1 <= int(refused.headers["retry-after"]) <= 10
            # The pages and the health checks still work.
            assert (await visitor.get("/schedule")).status_code == 200
            assert (await visitor.get("/api/v1/health")).status_code == 200

    asyncio.run(go())


def test_questions_take_turns_and_the_queue_is_short(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(limits, "WAITING", 2)
    running = most = 0

    async def slow(scope: Scope, receive: Receive, send: Send) -> None:
        nonlocal running, most
        running += 1
        most = max(most, running)
        await asyncio.sleep(0.05)
        running -= 1
        await answer(scope, receive, send)

    async def go() -> None:
        async with wrapped(slow, at_once=2) as visitor:
            replies = await asyncio.gather(
                *(visitor.post("/api/x", content=b"q") for _ in range(7))
            )
            assert sorted(r.status_code for r in replies) == [200] * 4 + [503] * 3
            assert {r.json()["code"] for r in replies if r.status_code == 503} == {"BUSY"}
            assert most == 2
            assert all(r.content == b"q" for r in replies if r.status_code == 200)
            assert (await visitor.post("/api/x", content=b"q")).status_code == 200  # places freed

    asyncio.run(go())


def test_a_crash_gives_its_turn_back() -> None:
    async def crash(*_: Any) -> None:
        raise RuntimeError

    async def go() -> None:
        async with wrapped(crash) as visitor:
            for _ in range(40):  # more than there are places
                with pytest.raises(RuntimeError):
                    await visitor.post("/api/x")

    asyncio.run(go())


def test_a_slow_upload_is_dropped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(limits, "UPLOAD_SECONDS", 0.01)
    sent = []

    async def never() -> Any:
        await asyncio.sleep(5)

    async def send(message: Any) -> None:
        sent.append(message)

    guarded = Limits(answer, per_minute=10, at_once=1, seconds=5, header=None)
    ask = {"type": "http", "path": "/api/x", "method": "POST", "headers": [], "client": ("1", 1)}
    asyncio.run(guarded(ask, never, send))
    assert sent[0]["status"] == 408


# ---- hard questions


def test_time_runs_out_only_inside_a_question() -> None:
    check_time()
    token = limits._deadline.set(time.monotonic() - 1)
    try:
        with pytest.raises(AppError, match="too long"):
            check_time()
    finally:
        limits._deadline.reset(token)


def crowd(n: int, **more: Any) -> dict[str, Any]:
    each = {"kind": "study", "start": "09:00", "end": "10:00", "date": "2027-01-04"}
    return {"commitments": [each | {"id": str(i)} | more for i in range(n)]}


def test_the_deadline_reaches_the_planner(monkeypatch: pytest.MonkeyPatch) -> None:
    # Every look at the clock finds a minute gone, so time is up at the first check.
    minutes = itertools.count(time.monotonic(), 60)
    monkeypatch.setattr(limits, "time", SimpleNamespace(monotonic=lambda: next(minutes)))
    reply = client.post(ANALYZE, json={"plan": crowd(1), "start": "2027-01-04"})
    assert (reply.status_code, reply.json()["code"]) == (503, "TOO_LONG")


@pytest.mark.parametrize(
    "plan",
    [
        crowd(300),  # everything at once: 45,000 clashes
        crowd(400, repeat={"weekdays": list(range(7))}),
    ],
)
def test_a_crowded_plan_is_refused_quickly(plan: dict[str, Any]) -> None:
    started = time.monotonic()
    reply = client.post(ANALYZE, json={"plan": plan, "start": "2027-01-04", "days": 42})
    assert (reply.status_code, reply.json()["code"]) == (422, "TOO_MUCH")
    assert time.monotonic() - started < 5
    assert "delete the extra ones" in reply.json()["message"]


# ---- settings


def test_settings_come_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    assert setting("SHIFTREACH_TEST", 7) == 7
    monkeypatch.setenv("SHIFTREACH_TEST", " 12 ")
    assert setting("SHIFTREACH_TEST", 7) == 12
    for wrong in ("0", "-3", "1.5", "lots"):
        monkeypatch.setenv("SHIFTREACH_TEST", wrong)
        with pytest.raises(SystemExit, match="whole number"):
            setting("SHIFTREACH_TEST", 7)


def test_versions_agree() -> None:
    package = Path(__file__).parents[2] / "frontend" / "package.json"
    assert json.loads(package.read_text())["version"] == VERSION


def test_no_other_site_is_given_access() -> None:
    evil = {"origin": "https://evil.example", "access-control-request-method": "POST"}
    for reply in (
        client.options(ANALYZE, headers=evil),
        client.get("/api/v1/health/live", headers=evil),
    ):
        assert not [h for h in reply.headers if h.startswith("access-control")]


# ---- freshness

NOW = datetime.now(UTC)
TODAY = date(2027, 1, 4)


def feed(ends: date) -> dict[str, Any]:
    return {"valid_until": ends.isoformat()}


def look(ago: float, failing: float | None = None) -> LastLook:
    since = None if failing is None else NOW - timedelta(days=failing)
    return LastLook(looked_at=NOW - timedelta(days=ago), failing_since=since)


@pytest.mark.parametrize(
    ("ends_in", "note", "expected"),
    [
        (30, None, []),
        (30, look(1), []),
        (30, look(0, failing=1), []),  # one bad day is normal
        (6, look(1), ["SCHEDULE_ENDS_SOON"]),
        (0, look(1), ["SCHEDULE_ENDS_SOON"]),  # still valid today
        (-1, look(1), ["SCHEDULE_EXPIRED"]),
        (30, look(4), ["REFRESH_STOPPED"]),
        (30, look(0, failing=4), ["REFRESH_FAILING"]),
        (-1, look(4), ["SCHEDULE_EXPIRED", "REFRESH_STOPPED"]),
    ],
)
def test_what_worries_an_operator(ends_in: int, note: LastLook | None, expected: list[str]) -> None:
    found = concerns(feed(TODAY + timedelta(days=ends_in)), TODAY, note)
    assert [c.code for c in found] == expected


def test_the_note_remembers_when_failing_began(tmp_path: Path) -> None:
    assert read_note(tmp_path) is None
    write_note(tmp_path, NOW)
    write_note(tmp_path, NOW + timedelta(hours=1), "no answer")
    write_note(tmp_path, NOW + timedelta(hours=2), "no answer")
    note = read_note(tmp_path)
    assert note and note.succeeded_at == NOW and note.failing_since == NOW + timedelta(hours=1)
    write_note(tmp_path, NOW + timedelta(hours=3))
    note = read_note(tmp_path)
    assert note and note.failing_since is None and note.reason == ""
    freshness.note_path(tmp_path).write_text("{half")
    assert read_note(tmp_path) is None
    write_note(tmp_path / "gone", NOW)  # nowhere to write: no crash


@pytest.mark.parametrize(
    "error", [httpx.ConnectError("no answer"), KeyError("trip_id"), MemoryError()]
)
def test_the_refresh_job_survives_any_failure(
    error: BaseException, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:  # fmt: skip
    waits: list[float] = []

    def fail(*_: Any) -> bool:
        raise error

    def sleep(seconds: float) -> None:
        waits.append(seconds)
        if len(waits) == 2:
            raise KeyboardInterrupt

    monkeypatch.setattr(ingest, "refresh", fail)
    monkeypatch.setattr(ingest.time, "sleep", sleep)
    with pytest.raises(KeyboardInterrupt):
        ingest.refresh_forever(tmp_path / "schedule.sqlite3", 24)
    assert waits == [3600, 3600]  # tries again in an hour, not at once and not tomorrow
    note = read_note(tmp_path)
    assert note and note.failing_since and type(error).__name__ in note.reason
    assert "previous schedule is unchanged" in capsys.readouterr().out


def test_health_reports_concerns_and_live_does_not_need_a_schedule(
    synthetic_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    assert client.get("/api/v1/health").status_code == 503
    alive = client.get("/api/v1/health/live")
    assert (alive.status_code, alive.json()) == (200, {"status": "ok", "version": VERSION})
    (tmp_path / "schedule.sqlite3").write_bytes(synthetic_db.read_bytes())
    assert client.get("/api/v1/health").json()["status"] == "ok"
    write_note(tmp_path, NOW - timedelta(days=9))
    body = client.get("/api/v1/health").json()
    assert body["status"] == "attention"
    assert [c["code"] for c in body["concerns"]] == ["REFRESH_STOPPED"]


def test_nothing_private_is_logged(
    caplog: pytest.LogCaptureFixture, capsys: pytest.CaptureFixture[str]
) -> None:
    secret = "12 Secret Street"
    asks: list[Callable[[], Any]] = [
        lambda: client.post(ANALYZE, json={"plan": crowd(1, title=secret), "start": "2027-01-04"}),
        lambda: client.post(
            ANALYZE, json={"plan": crowd(300, title=secret), "start": "2027-01-04"}
        ),
        lambda: client.post(ANALYZE, json={"plan": {"commitments": [secret]}}),
        lambda: client.get("/api/v1/stops/search", params={"q": secret}),
    ]
    with caplog.at_level("DEBUG"):
        for ask in asks:
            ask()
    # httpx is the test's own client, writing the address it calls.
    written = " ".join(r.getMessage() for r in caplog.records if not r.name.startswith("httpx"))
    output = capsys.readouterr()
    assert secret not in written + output.out + output.err and "Secret" not in written
