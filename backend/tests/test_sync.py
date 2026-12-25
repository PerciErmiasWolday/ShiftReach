"""The optional calendar service, from signing in to disconnecting.

Google and Microsoft are SIMULATED here, from their public documentation. These tests show that
ShiftRun does its part. They do not show that a real account works.
"""

import json
import logging
import re
from collections.abc import Callable, Iterator
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

import httpx
import pytest
from cryptography.fernet import Fernet, MultiFernet
from fastapi.testclient import TestClient

from app.main import app
from app.sync.api import running
from app.sync.service import DOWN, EVERY, EVERY_WITH_HOOK, FORGET_AFTER, SIGN_IN, SyncService
from app.sync.settings import Client, SyncSettings, from_environment

START = datetime(2027, 1, 5, 12, tzinfo=ZoneInfo("America/Chicago")).timestamp()
KEY = Fernet.generate_key()


class Clock:
    now = START

    def __call__(self) -> float:
        return self.now


class Simulated:
    """What both simulated providers share: tokens that end, and answers that can be spoiled."""

    def __init__(self, clock: Clock) -> None:
        self.clock = clock
        self.refresh = "refresh-0"
        self.access: dict[str, float] = {}
        self.revoked = False
        self.spoil: Callable[[httpx.Request], httpx.Response | None] = lambda _: None
        self.asked: list[httpx.Request] = []
        self.events: dict[str, dict[str, Any]] = {}
        self.log: list[str] = []  # ids, in the order they changed
        self.oldest_marker = 0
        self.hooks: dict[str, dict[str, Any]] = {}

    def put(self, id: str, **event: Any) -> None:
        self.events[id] = {**self.events.get(id, {}), "id": id, **event}
        self.log.append(id)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request)
        spoiled = self.spoil(request)
        if spoiled:
            return spoiled
        if request.url.path.endswith("/token"):
            return self.token({k: v[0] for k, v in parse_qs(request.content.decode()).items()})
        if request.url.path == "/revoke":
            self.revoked = True
            return httpx.Response(200, json={})
        held = request.headers.get("authorization", "").removeprefix("Bearer ")
        if self.revoked or self.access.get(held, 0) <= self.clock.now:
            return httpx.Response(401, json={"error": {"code": 401}})
        return self.answer(request)

    def token(self, form: dict[str, str]) -> httpx.Response:
        if form["client_secret"] != "s3cret":
            return httpx.Response(401, json={"error": "invalid_client"})
        good = (
            form.get("code") == "good-code" and form.get("code_verifier")
            if form["grant_type"] == "authorization_code"
            else form.get("refresh_token") == self.refresh and not self.revoked
        )
        if not good:
            return httpx.Response(400, json={"error": "invalid_grant"})
        self.revoked = False
        access = f"access-{len(self.access)}"
        self.access[access] = self.clock.now + 3600
        return httpx.Response(200, json={"access_token": access, "expires_in": 3600} | self.more())

    def more(self) -> dict[str, Any]:
        raise NotImplementedError

    def answer(self, request: httpx.Request) -> httpx.Response:
        raise NotImplementedError

    def since(self, marker: str) -> list[dict[str, Any]] | None:
        at = int(marker)
        if at < self.oldest_marker:
            return None
        return [self.events[i] for i in dict.fromkeys(self.log[at:])]


class SimulatedGoogle(Simulated):
    scope = (
        "https://www.googleapis.com/auth/calendar.calendarlist.readonly "
        "https://www.googleapis.com/auth/calendar.events.readonly"
    )

    def more(self) -> dict[str, Any]:
        return {"refresh_token": self.refresh, "scope": self.scope}

    def answer(self, request: httpx.Request) -> httpx.Response:
        path, query = request.url.path, dict(request.url.params)
        if path.endswith("/calendarList"):
            items = [{"id": "me@example.com", "summary": "Me", "primary": True},
                     {"id": "work", "summary": "WhenToWork"}]  # fmt: skip
            return httpx.Response(200, json={"items": items})
        if path.endswith("/events/watch"):
            body = json.loads(request.content)
            self.hooks[body["id"]] = body
            expires = str(int((self.clock.now + 604800) * 1000))
            return httpx.Response(
                200, json={"id": body["id"], "resourceId": "r", "expiration": expires}
            )
        if path.endswith("/channels/stop"):
            del self.hooks[json.loads(request.content)["id"]]
            return httpx.Response(204)
        assert path == "/calendar/v3/calendars/work/events", path
        marker = str(len(self.log))
        if "syncToken" in query:
            assert not {"timeMin", "timeMax"} & set(query)  # Google refuses them together
            items = self.since(query["syncToken"])
            if items is None:
                return httpx.Response(410, json={"error": {"code": 410}})
        else:
            items = list(self.events.values())
        # Two to a page, to go through paging as well.
        page = int(query.get("pageToken", 0))
        reply: dict[str, Any] = {"items": items[page : page + 2]}
        reply |= (
            {"nextPageToken": str(page + 2)} if items[page + 2 :] else {"nextSyncToken": marker}
        )
        return httpx.Response(200, json=reply)


class SimulatedMicrosoft(Simulated):
    renewals = 0

    def more(self) -> dict[str, Any]:
        self.renewals += 1
        self.refresh = f"refresh-{self.renewals}"  # Microsoft replaces it at every use
        return {"refresh_token": self.refresh, "scope": "Calendars.Read"}

    def answer(self, request: httpx.Request) -> httpx.Response:
        path, query = request.url.path.removeprefix("/v1.0"), dict(request.url.params)
        api = "https://graph.microsoft.com/v1.0"
        if path == "/me/calendars":
            items = [{"id": "main", "name": "Calendar", "isDefaultCalendar": True},
                     {"id": "side", "name": "Side job"}]  # fmt: skip
            return httpx.Response(200, json={"value": items})
        if path == "/subscriptions":
            body = json.loads(request.content)
            self.hooks["sub"] = body
            return httpx.Response(201, json={"id": "sub"})
        if path == "/subscriptions/sub":
            if request.method == "DELETE":
                del self.hooks["sub"]
                return httpx.Response(204)
            self.hooks["sub"] |= json.loads(request.content)
            return httpx.Response(200, json={"id": "sub"})
        if path == "/me/calendarView/delta":
            assert "$select" not in query  # Microsoft refuses it
            link = f"{api}/me/calendarView/delta?$deltatoken={len(self.log)}"
            items = list(self.events.values())
            if "$deltatoken" in query:
                changed = self.since(query["$deltatoken"])
                if changed is None:
                    return httpx.Response(410, json={"error": {"code": "syncStateNotFound"}})
                items = changed
            return httpx.Response(200, json={"value": items, "@odata.deltaLink": link})
        assert path in ("/me/calendars/main/calendarView", "/me/calendars/side/calendarView"), path
        found = [e for e in self.events.values() if not e.get("gone")]
        return httpx.Response(200, json={"value": found})


class World:
    """One ShiftRun server, two simulated providers and a clock that can be moved."""

    def __init__(self, folder: Path, url: str = "https://shiftrun.test") -> None:
        self.clock = Clock()
        self.google, self.microsoft = SimulatedGoogle(self.clock), SimulatedMicrosoft(self.clock)
        self.settings = SyncSettings(
            MultiFernet([Fernet(KEY)]), url, folder,
            {"google": Client("g-id", "s3cret"), "microsoft": Client("m-id", "s3cret")},
        )  # fmt: skip
        http = httpx.Client(transport=httpx.MockTransport(self._route))
        self.service = SyncService(self.settings, http, self.clock)
        app.dependency_overrides[running] = lambda: self.service
        self.browser = self.new_browser()

    def _route(self, request: httpx.Request) -> httpx.Response:
        google = request.url.host in ("www.googleapis.com", "oauth2.googleapis.com")
        assert google or request.url.host in ("graph.microsoft.com", "login.microsoftonline.com")
        return (self.google if google else self.microsoft)(request)

    def new_browser(self) -> TestClient:
        return TestClient(app, base_url=self.settings.public_url, follow_redirects=False)

    def sign_in(self, provider: str = "google", connection: str | None = None) -> str:
        """The person agrees on the provider's page and is sent back."""
        reply = self.browser.post(
            f"/api/v1/sync/connect/{provider}", json={"connection_id": connection}
        )
        state = parse_qs(urlsplit(reply.json()["url"]).query)["state"][0]
        back = self.come_back(provider, state)
        assert back.startswith("/import?connected="), back
        return back.split("=")[1]

    def come_back(self, provider: str, state: str, code: str = "good-code") -> str:
        reply = self.browser.get(
            f"/api/v1/sync/callback/{provider}", params={"state": state, "code": code}
        )
        assert reply.status_code == 303
        return str(reply.headers["location"])

    def follow(self, provider: str = "google", calendar: str = "work") -> str:
        connection = self.sign_in(provider)
        reply = self.browser.post(
            f"/api/v1/sync/connections/{connection}/calendars", json={"calendar_id": calendar}
        )
        assert reply.status_code == 200, reply.text
        return str(reply.json()["id"])

    def feed(self, id: str) -> dict[str, Any]:
        reply = self.browser.get(f"/api/v1/sync/calendars/{id}")
        assert reply.status_code == 200, reply.text
        return dict(reply.json())

    def ids(self, id: str) -> list[str]:
        return sorted(e["id"] for e in self.feed(id)["events"])

    def later(self, seconds: float) -> int:
        self.clock.now += seconds
        return self.service.run_due()

    def tables(self) -> dict[str, int]:
        with self.service.store.open() as db:
            return {t: db.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
                    for t in ("people", "sign_ins", "connections", "calendars")}  # fmt: skip


@pytest.fixture
def world(tmp_path: Path) -> Iterator[World]:
    yield World(tmp_path / "sync")
    app.dependency_overrides.pop(running, None)


def at(clock: str, day: str = "2027-01-06") -> dict[str, str]:
    return {"dateTime": f"{day}T{clock}:00-06:00"}


def graph(clock: str, day: str = "2027-01-06") -> dict[str, str]:
    return {"dateTime": f"{day}T{clock}:00.0000000", "timeZone": "UTC"}


def shift(world: World, id: str = "a", start: str = "16:00", end: str = "20:00") -> None:
    world.google.put(id, summary="Desk", status="confirmed", start=at(start), end=at(end))


# ---- off by default


def test_without_a_setup_nothing_is_offered() -> None:
    client = TestClient(app)
    assert client.get("/api/v1/sync").json() == {"providers": [], "connections": []}
    assert client.post("/api/v1/sync/connect/google", json={}).status_code == 404
    assert "set-cookie" not in client.get("/api/v1/sync").headers


def test_half_a_setup_stops_the_server(monkeypatch: pytest.MonkeyPatch) -> None:
    def fails(**env: str) -> str:
        for name, value in env.items():
            monkeypatch.setenv(f"SHIFTREACH_{name}", value)
        with pytest.raises(SystemExit) as stop:
            from_environment()
        return str(stop.value)

    assert from_environment() is None
    assert "not a usable key" in (said := fails(SYNC_KEY="my-key")) and "my-key" not in said
    assert "PUBLIC_URL" in fails(SYNC_KEY=KEY.decode(), PUBLIC_URL="http://shiftrun.example")
    assert "no Google or Microsoft" in fails(PUBLIC_URL="https://shiftrun.example")
    assert "set together" in fails(GOOGLE_CLIENT_ID="id")
    monkeypatch.setenv("SHIFTREACH_GOOGLE_CLIENT_SECRET", "x")
    made = from_environment()
    assert made and list(made.clients) == ["google"]


# ---- signing in


def test_only_reading_is_asked_for(world: World) -> None:
    for provider, scopes in {
        "google": {"https://www.googleapis.com/auth/calendar.calendarlist.readonly",
                   "https://www.googleapis.com/auth/calendar.events.readonly"},
        "microsoft": {"offline_access", "https://graph.microsoft.com/Calendars.Read"},
    }.items():  # fmt: skip
        reply = world.browser.post(f"/api/v1/sync/connect/{provider}", json={})
        asked = parse_qs(urlsplit(reply.json()["url"]).query)
        assert set(asked["scope"][0].split()) == scopes
        assert asked["code_challenge_method"] == ["S256"]
        assert asked["redirect_uri"] == [f"https://shiftrun.test/api/v1/sync/callback/{provider}"]
        cookie = reply.headers["set-cookie"]
        assert all(part in cookie for part in ("HttpOnly", "Secure", "SameSite=lax"))


def test_a_sign_in_works_once_and_only_in_the_browser_that_started_it(world: World) -> None:
    def start() -> str:
        reply = world.browser.post("/api/v1/sync/connect/google", json={})
        return parse_qs(urlsplit(reply.json()["url"]).query)["state"][0]

    state, mine = start(), world.browser
    world.browser = world.new_browser()  # someone else's browser, or a planted link
    assert world.come_back("google", state) == "/import?sync=failed"
    world.browser = mine
    assert world.come_back("google", state) == "/import?sync=failed"  # used up
    assert world.come_back("google", start(), code="") == "/import?sync=refused"
    assert world.come_back("google", start(), code="bad") == "/import?sync=failed"
    assert world.come_back("google", "invented") == "/import?sync=failed"
    late = start()
    world.clock.now += 3600
    assert world.come_back("google", late) == "/import?sync=failed"
    assert world.tables()["connections"] == 0


def test_one_box_left_unticked_connects_nothing(world: World) -> None:
    world.google.scope = world.google.scope.split()[0]
    reply = world.browser.post("/api/v1/sync/connect/google", json={})
    state = parse_qs(urlsplit(reply.json()["url"]).query)["state"][0]
    assert world.come_back("google", state) == "/import?sync=failed"
    assert world.tables()["connections"] == 0


# ---- Google, while ShiftRun is closed


def test_new_changed_and_cancelled_shifts_arrive_with_the_app_closed(world: World) -> None:
    shift(world, "a")
    shift(world, "b", "08:00", "10:00")
    shift(world, "c", "12:00", "13:00")
    id = world.follow()
    assert world.ids(id) == ["a", "b", "c"]  # over two pages
    shift(world, "a", "17:00", "21:00")
    shift(world, "d", "22:00", "23:00")
    world.google.put("b", status="cancelled")
    before = len(world.google.asked)
    assert world.later(EVERY_WITH_HOOK * 1.2) == 1
    assert world.ids(id) == ["a", "c", "d"]
    feed = world.feed(id)
    assert next(e for e in feed["events"] if e["id"] == "a")["start"] == at("17:00")
    reads = [r for r in world.google.asked[before:] if r.url.path.endswith("/events")]
    assert reads and all("syncToken" in r.url.params for r in reads)  # only what changed
    assert datetime.fromisoformat(feed["checked_at"]).timestamp() == world.clock.now


def test_a_changed_series_is_read_again_in_full(world: World) -> None:
    def date(day: str, **more: Any) -> None:
        world.google.put(
            f"s_{day}", summary="Class", recurringEventId="s", start=at("09:00", day),
            originalStartTime=at("09:00", day), end=at("10:00", day), **more,
        )  # fmt: skip

    date("2027-01-06")
    date("2027-01-13")
    id = world.follow()
    date("2027-01-13", status="cancelled")
    before = len(world.google.asked)
    world.later(EVERY_WITH_HOOK * 1.2)
    assert world.ids(id) == ["s_2027-01-06"]
    assert any("timeMin" in r.url.params for r in world.google.asked[before:])


def test_a_lost_place_in_the_list_of_changes_starts_over(world: World) -> None:
    shift(world, "a")
    id = world.follow()
    shift(world, "b")
    world.google.oldest_marker = 99  # 410 GONE
    world.later(EVERY_WITH_HOOK * 1.2)
    assert world.ids(id) == ["a", "b"] and world.feed(id)["problem"] is None


def test_the_dates_move_on_with_the_weeks(world: World) -> None:
    id = world.follow()
    assert (world.feed(id)["first"], world.feed(id)["last"]) == ("2027-01-04", "2027-07-03")
    world.later(7 * 86400)
    assert world.feed(id)["first"] == "2027-01-11"


def test_the_feed_goes_straight_into_the_comparison(world: World) -> None:
    shift(world)
    feed = world.feed(world.follow())
    plan = {"calendars": [{"id": "google:work", "name": "W", "rules": []}]}
    body = {"plan": plan, "first": feed["first"], "last": feed["last"], "google": feed["events"],
            "google_calendar_id": feed["calendar_id"]}  # fmt: skip
    (change,) = world.browser.post("/api/v1/calendar/preview", json=body).json()["changes"]
    assert (change["title"], change["date"], change["start"]) == ("Desk", "2027-01-06", "16:00:00")


def test_following_the_same_calendar_twice_keeps_one(world: World) -> None:
    connection = world.sign_in()
    url = f"/api/v1/sync/connections/{connection}/calendars"
    names = [c["name"] for c in world.browser.get(url).json()]
    assert names == ["Me", "WhenToWork"]
    ids = {world.browser.post(url, json={"calendar_id": "work"}).json()["id"] for _ in range(2)}
    assert len(ids) == 1 and world.tables()["calendars"] == 1
    assert world.browser.post(url, json={"calendar_id": "other"}).status_code == 404


# ---- trouble


def test_an_expired_token_is_renewed_and_the_permission_can_end(world: World) -> None:
    shift(world)
    id = world.follow()
    world.later(2 * 3600)  # the short-lived token is over
    assert world.feed(id)["problem"] is None
    world.google.revoked = True  # taken back in the Google account, or 7 days in testing
    world.later(2 * 3600)
    feed = world.feed(id)
    assert (feed["problem"], feed["signed_in"]) == (SIGN_IN, False)
    assert world.ids(id) == ["a"]  # nothing is thrown away
    asked = len(world.google.asked)
    assert world.later(86400) == 0 and len(world.google.asked) == asked  # no pointless knocking

    (connection,) = world.browser.get("/api/v1/sync").json()["connections"]
    assert connection["signed_in"] is False
    world.google.refresh = "refresh-new"
    shift(world, "b")
    assert world.sign_in(connection=connection["id"]) == connection["id"]
    world.service.run_due()
    assert world.ids(id) == ["a", "b"] and world.feed(id)["signed_in"]


@pytest.mark.parametrize("status", [None, 429, 500, 503])
def test_a_failing_provider_is_left_alone_longer_each_time(
    world: World, status: int | None
) -> None:
    shift(world)
    id = world.follow()

    def down(request: httpx.Request) -> httpx.Response:
        if status is None:
            raise httpx.ConnectError("no route", request=request)
        return httpx.Response(status, json={})

    world.google.spoil = down
    world.later(EVERY_WITH_HOOK * 1.2)
    checked = world.feed(id)["checked_at"]
    assert world.feed(id)["problem"] == DOWN and world.ids(id) == ["a"]
    asked = len(world.google.asked)
    assert world.later(60) == 0  # not yet
    tries = sum(world.later(600) for _ in range(144))  # a day
    assert 5 <= tries <= 14 and len(world.google.asked) - asked <= 2 * tries
    assert world.feed(id)["checked_at"] == checked  # still says when it last worked
    world.google.spoil = lambda _: None
    shift(world, "b")
    world.later(8 * 3600)
    assert world.feed(id)["problem"] is None and world.ids(id) == ["a", "b"]


def test_retry_after_is_respected(world: World) -> None:
    world.follow()
    world.google.spoil = lambda _: httpx.Response(429, headers={"retry-after": "7200"})
    world.later(EVERY_WITH_HOOK * 1.2)
    assert world.later(7000) == 0
    assert world.later(300) == 1


def test_a_calendar_that_is_gone_is_a_problem_and_not_an_empty_one(world: World) -> None:
    shift(world)
    id = world.follow()
    world.google.spoil = lambda r: (
        httpx.Response(404, json={"error": {}}) if r.url.path.endswith("/events") else None
    )
    world.later(EVERY_WITH_HOOK * 1.2)
    assert "gone" in world.feed(id)["problem"] and world.ids(id) == ["a"]


def test_an_unknown_answer_about_a_token_does_not_throw_the_sign_in_away(world: World) -> None:
    id = world.follow()
    world.google.spoil = lambda r: (
        httpx.Response(400, json={"error": "odd"}) if r.url.path == "/token" else None
    )
    world.later(2 * 3600)
    assert world.feed(id)["problem"] == DOWN and world.feed(id)["signed_in"]


def test_sync_now_reads_at_once_but_not_over_and_over(world: World) -> None:
    id = world.follow()
    shift(world)
    world.clock.now += 6
    url = f"/api/v1/sync/calendars/{id}/check"
    assert [e["id"] for e in world.browser.post(url).json()["events"]] == ["a"]
    asked = len(world.google.asked)
    world.browser.post(url)
    assert len(world.google.asked) == asked


# ---- notices


def google_notice(world: World, hook: str, token: str, state: str = "exists") -> None:
    headers = {"X-Goog-Channel-ID": hook, "X-Goog-Channel-Token": token,
               "X-Goog-Resource-State": state}  # fmt: skip
    reply = world.new_browser().post("/api/v1/sync/hooks/google", headers=headers)
    assert reply.status_code == 204  # the same answer to everyone


def test_googles_notice_brings_the_next_check_forward(world: World) -> None:
    id = world.follow()
    ((hook, body),) = world.google.hooks.items()
    assert body["address"] == "https://shiftrun.test/api/v1/sync/hooks/google"
    shift(world)
    google_notice(world, hook, "guessed")
    google_notice(world, "invented", body["token"])
    google_notice(world, hook, body["token"], state="sync")
    assert world.later(30) == 0
    google_notice(world, hook, body["token"])
    assert world.later(1) == 1 and world.ids(id) == ["a"]


def test_a_notice_during_a_check_is_not_lost(world: World) -> None:
    id = world.follow()
    ((hook, body),) = world.google.hooks.items()

    def interrupt(request: httpx.Request) -> None:
        world.google.spoil = lambda _: None
        google_notice(world, hook, body["token"])

    world.google.spoil = interrupt
    world.later(EVERY_WITH_HOOK * 1.2)
    shift(world)
    assert world.later(1) == 1 and world.ids(id) == ["a"]


def test_notices_are_renewed_before_they_run_out(world: World) -> None:
    world.follow()
    first = set(world.google.hooks)
    for _ in range(150):
        world.later(3600)
    assert len(world.google.hooks) == 1 and set(world.google.hooks) != first


def test_without_https_or_when_notices_fail_the_schedule_does_the_work(tmp_path: Path) -> None:
    for url, broken in (("http://localhost:8080", False), ("https://shiftrun.test", True)):
        world = World(tmp_path / str(broken), url)
        if broken:
            world.google.spoil = lambda r: (
                httpx.Response(400, json={}) if r.url.path.endswith("/watch") else None
            )
        id = world.follow()
        assert world.google.hooks == {}
        shift(world)
        assert world.later(EVERY * 1.2) == 1
        assert world.ids(id) == ["a"] and world.feed(id)["problem"] is None
    app.dependency_overrides.pop(running, None)


# ---- Outlook


def meeting(world: World, id: str = "a", clock: str = "22:00", **more: Any) -> None:
    world.microsoft.put(
        id, subject="Desk", start=graph(clock), end=graph("23:30"), isAllDay=False,
        location={"displayName": "Gym", "address": {"street": "1 Private Rd"}},
        body={"content": "private words"}, attendees=["someone"], **more,
    )  # fmt: skip


def test_outlook_lifecycle_with_rotating_tokens(world: World) -> None:
    meeting(world)
    id = world.follow("microsoft", "main")
    feed = world.feed(id)
    assert "rivate" not in json.dumps(feed) and "someone" not in json.dumps(feed)
    used = world.microsoft.refresh
    world.later(2 * 3600)
    assert world.microsoft.refresh != used  # the replaced token was used, and replaced again
    world.later(2 * 3600)
    assert world.feed(id)["problem"] is None

    before = len(world.microsoft.asked)
    world.later(EVERY_WITH_HOOK * 1.2)
    paths = [r.url.path for r in world.microsoft.asked[before:]]
    assert "/v1.0/me/calendarView/delta" in paths and not any(
        p.endswith("/calendarView") for p in paths
    )

    meeting(world, "b")
    meeting(world, "a", clock="21:00")
    world.later(EVERY_WITH_HOOK * 1.2)
    assert world.ids(id) == ["a", "b"]
    world.microsoft.put("a", gone=True)
    meeting(world, "b", isCancelled=True)
    world.later(EVERY_WITH_HOOK * 1.2)
    assert world.ids(id) == []
    world.microsoft.oldest_marker = 99
    meeting(world, "c")
    world.later(EVERY_WITH_HOOK * 1.2)
    assert world.ids(id) == ["c"]


def test_outlook_calendars_without_a_list_of_changes_are_read_whole(world: World) -> None:
    id = world.follow("microsoft", "side")
    assert world.microsoft.hooks == {}
    meeting(world)
    world.later(EVERY * 1.2)
    assert world.ids(id) == ["a"]


def test_outlook_notices(world: World) -> None:
    client = world.new_browser()
    url = "/api/v1/sync/hooks/microsoft"
    hello = client.post(url, params={"validationToken": "Validation: <b> ok"})
    assert (hello.status_code, hello.text) == (200, "Validation: <b> ok")
    assert hello.headers["content-type"].startswith("text/plain")

    id = world.follow("microsoft", "main")
    secret = world.microsoft.hooks["sub"]["clientState"]

    def notice(state: str, **more: str) -> int:
        body = {"value": [{"subscriptionId": "sub", "clientState": state, **more}]}
        # Sent in pieces, without saying how long it is.
        return client.post(url, content=iter([json.dumps(body).encode()])).status_code

    meeting(world)
    assert notice("wrong") == 202 and world.later(1) == 0
    assert notice(secret) == 202 and world.later(1) == 1 and world.ids(id) == ["a"]
    until = world.microsoft.hooks["sub"]["expirationDateTime"]
    world.clock.now += 3600
    notice(secret, lifecycleEvent="reauthorizationRequired")
    world.later(2)
    assert world.microsoft.hooks["sub"]["expirationDateTime"] > until
    notice(secret, lifecycleEvent="subscriptionRemoved")
    world.later(1)
    assert world.microsoft.hooks["sub"]["clientState"] != secret  # a new one was made
    assert client.post(url, content=b"nonsense").status_code == 400
    assert client.post(url, content=iter([b"x" * 300_000])).status_code == 413


def test_a_link_to_another_site_never_gets_the_token(world: World) -> None:
    id = world.follow("microsoft", "side")
    world.microsoft.spoil = lambda r: (
        httpx.Response(200, json={"value": [], "@odata.nextLink": "https://evil.test/x"})
        if r.url.path.endswith("/calendarView") else None
    )  # fmt: skip
    world.later(EVERY * 1.2)  # _route would refuse the other site
    assert world.feed(id)["problem"] == DOWN


# ---- privacy and leaving


def test_nobody_else_can_see_or_touch_it(world: World) -> None:
    shift(world)
    id = world.follow()
    (connection,) = world.browser.get("/api/v1/sync").json()["connections"]
    for stranger in (world.new_browser(), world.new_browser()):
        stranger.cookies.set("shiftrun_sync", "a-guess")
        assert stranger.get("/api/v1/sync").json()["connections"] == []
        mine = f"/api/v1/sync/connections/{connection['id']}"
        for method, url in [
            ("GET", f"/api/v1/sync/calendars/{id}"), ("POST", f"/api/v1/sync/calendars/{id}/check"),
            ("DELETE", f"/api/v1/sync/calendars/{id}"), ("GET", f"{mine}/calendars"),
            ("DELETE", mine),
        ]:  # fmt: skip
            assert stranger.request(method, url).status_code == 404, url
        stranger.delete("/api/v1/sync")
    assert world.ids(id) == ["a"]


def test_the_file_and_the_log_say_nothing_about_anyone(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO)
    world.google.put("a", summary="Secret Bakery", location="12 Hidden St", start=at("16:00"),
                     end=at("20:00"))  # fmt: skip
    id = world.follow()
    world.google.spoil = lambda r: (
        httpx.Response(200, json={"items": [{}]}) if r.url.path.endswith("/events") else None
    )
    world.later(EVERY_WITH_HOOK * 1.2)  # an answer that makes no sense
    assert world.ids(id) == ["a"] and world.feed(id)["problem"] == DOWN
    stored = world.service.store.path.read_bytes()
    cookie = world.browser.cookies["shiftrun_sync"]
    for secret in ("Secret Bakery", "Hidden St", "refresh-0", "access-", "WhenToWork", cookie):
        assert secret.encode() not in stored, secret
        assert secret not in caplog.text, secret
    assert "A calendar check failed: KeyError" in caplog.text
    assert world.service.store.path.stat().st_mode & 0o077 == 0


def test_disconnecting_deletes_everything_and_hands_the_permission_back(world: World) -> None:
    shift(world)
    id = world.follow()
    assert world.browser.delete(f"/api/v1/sync/calendars/{id}").status_code == 200
    assert world.google.revoked and world.google.hooks == {}
    assert set(world.tables().values()) == {0}
    assert world.browser.get(f"/api/v1/sync/calendars/{id}").status_code == 404
    assert world.later(86400) == 0


def test_disconnecting_works_while_the_provider_is_down(world: World) -> None:
    world.follow()
    world.follow("microsoft", "main")
    down = lambda _: httpx.Response(503)  # noqa: E731
    world.google.spoil = world.microsoft.spoil = down
    assert world.browser.delete("/api/v1/sync").status_code == 200
    assert set(world.tables().values()) == {0}


def test_leaving_one_of_two_calendars_keeps_the_other(world: World) -> None:
    connection = world.sign_in()
    url = f"/api/v1/sync/connections/{connection}/calendars"
    world.google.spoil = lambda r: (
        httpx.Response(200, json={"items": []}) if "example.com" in r.url.path
        and r.method == "GET" else None
    )  # fmt: skip
    ids = [world.browser.post(url, json={"calendar_id": c}).json()["id"]
           for c in ("work", "me@example.com")]  # fmt: skip
    world.browser.delete(f"/api/v1/sync/calendars/{ids[1]}")
    assert not world.google.revoked and world.tables()["calendars"] == 1
    assert world.feed(ids[0])["problem"] is None


def test_people_who_stop_coming_are_forgotten(world: World) -> None:
    world.follow()
    world.browser.get("/api/v1/sync")
    for _ in range(20):
        world.later(FORGET_AFTER / 18)
    assert world.google.revoked and set(world.tables().values()) == {0}


def test_the_key_can_be_replaced_but_not_lost(world: World) -> None:
    shift(world)
    id = world.follow()
    new = Fernet(Fernet.generate_key())

    def restart(*keys: Fernet) -> None:
        http = httpx.Client(transport=httpx.MockTransport(world._route))
        world.service = SyncService(
            replace(world.settings, vault=MultiFernet(keys)), http, world.clock
        )

    with pytest.raises(SystemExit, match="old key"):
        restart(new)
    restart(new, Fernet(KEY))
    restart(new)  # after one start with both, the old one is not needed
    assert world.feed(id)["name"] == "WhenToWork" and world.ids(id) == ["a"]
    shift(world, "b")
    world.later(2 * 3600)
    assert world.ids(id) == ["a", "b"]


def test_a_full_server_says_so(world: World) -> None:
    object.__setattr__(world.settings, "most_people", 0)
    reply = world.browser.post("/api/v1/sync/connect/google", json={})
    state = parse_qs(urlsplit(reply.json()["url"]).query)["state"][0]
    assert world.come_back("google", state) == "/import?sync=full"
    assert world.google.revoked  # the permission we cannot use is handed back


def test_the_service_only_ever_reads(world: World) -> None:
    """Every request that could change something is a sign-in or about notices, never an event."""
    shift(world)
    meeting(world)
    world.follow()
    world.follow("microsoft", "main")
    world.browser.delete("/api/v1/sync")
    writes = {
        r.url.path for r in world.google.asked + world.microsoft.asked if r.method != "GET"
    }  # fmt: skip
    allowed = r".*/(token|revoke|events/watch|channels/stop|subscriptions(/sub)?)"
    assert writes and all(re.fullmatch(allowed, path) for path in writes)
