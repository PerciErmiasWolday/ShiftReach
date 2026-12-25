"""Keeps the copies fresh: on a schedule, and sooner when a provider says something changed.

Notices from providers can get lost, so they only ever bring the next check forward. The schedule
is what is relied on.
"""

import base64
import hashlib
import hmac
import logging
import random
import secrets
import sqlite3
import time
from collections import defaultdict
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta
from threading import Event, Lock, Thread
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from app.errors import AppError
from app.sync.providers import (
    KINDS,
    AccessExpired,
    Copy,
    Hook,
    Provider,
    Refused,
    Remote,
    SignInNeeded,
    Tokens,
    Unavailable,
)
from app.sync.settings import SyncSettings
from app.sync.store import Store, digest

logger = logging.getLogger("uvicorn.error")
# These would write calendar addresses, which can be email addresses, to a log.
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)

MINUTE, HOUR, DAY = 60, 3600, 86400
TICK = 15.0  # how often to look for calendars that are due
EVERY = 15 * MINUTE  # without notices from the provider
EVERY_WITH_HOOK = HOUR
LONGEST_PAUSE = 6 * HOUR
CLAIM = (
    10 * MINUTE
)  # a check that never ends, because the server stopped, is tried again after this
SIGN_IN_TIME = 10 * MINUTE
FORGET_AFTER = 90 * DAY  # without opening ShiftRun
DAYS_AHEAD = 180  # the same as in the browser
MOST_CONNECTIONS, MOST_CALENDARS = 6, 10  # per person, per connection
ZONE = ZoneInfo("America/Chicago")
NEVER = 1e12

SIGN_IN = "The sign-in has ended. Sign in again to go on."
DOWN = "The calendar service is not answering. ShiftRun keeps trying."


def window(now: float) -> tuple[date, date]:
    """From this week's Monday. It moves once a week, and then everything is read again."""
    today = datetime.fromtimestamp(now, ZONE).date()
    first = today - timedelta(days=today.weekday())
    return first, first + timedelta(days=DAYS_AHEAD)


@dataclass
class Row:
    """One followed calendar, with what is needed to read it."""

    id: str
    connection_id: str
    provider: str
    tokens: Tokens | None
    remote: Remote
    copy: Copy | None
    checked_at: float | None
    problem: str | None
    failures: int
    hook: Hook | None


class SyncService:
    def __init__(
        self,
        settings: SyncSettings,
        http: httpx.Client | None = None,
        now: Callable[[], float] = time.time,
    ) -> None:
        self.settings = settings
        self.store = Store(settings)
        self.now = now
        http = http or httpx.Client(timeout=10, follow_redirects=False)
        self.providers: dict[str, Provider] = {
            name: KINDS[name](client, http) for name, client in settings.clients.items()
        }
        self.wake = Event()
        self.stopping = Event()
        self._locks: dict[str, Lock] = defaultdict(Lock)
        self._next_tidy = 0.0

    # ---- people

    def person(self, secret: str | None) -> int | None:
        if not secret:
            return None
        now = self.now()
        with self.store.open() as db:
            row = db.execute(
                "SELECT id, seen_at FROM people WHERE secret = ?", (digest(secret),)
            ).fetchone()
            if row and now - row["seen_at"] > HOUR:
                db.execute("UPDATE people SET seen_at = ? WHERE id = ?", (now, row["id"]))
        return row["id"] if row else None

    # ---- signing in

    def _redirect(self, provider: str) -> str:
        return f"{self.settings.public_url}/api/v1/sync/callback/{provider}"

    def start_sign_in(self, secret: str, provider: str, connection_id: str | None) -> str:
        """The address to send the person to. `secret` ties the way back to this browser."""
        kind = self._provider(provider)
        person = self.person(secret)
        if connection_id:
            self._own_connection(person, connection_id, provider)
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
        with self.store.open() as db:
            db.execute("DELETE FROM sign_ins WHERE expires_at < ?", (self.now(),))
            db.execute(
                "INSERT INTO sign_ins VALUES (?, ?, ?, ?, ?, ?)",
                (digest(state), digest(secret), provider, connection_id,
                 self.store.seal(verifier), self.now() + SIGN_IN_TIME),
            )  # fmt: skip
        hashed = hashlib.sha256(verifier.encode()).digest()
        challenge = base64.urlsafe_b64encode(hashed).rstrip(b"=").decode()
        return kind.sign_in_url(self._redirect(provider), state, challenge)

    def finish_sign_in(self, secret: str | None, provider: str, state: str, code: str) -> str:
        """Returns the id of the connection. Only the browser that started can finish."""
        kind = self._provider(provider)
        with self.store.open() as db:
            begun = db.execute(
                "DELETE FROM sign_ins WHERE state = ? RETURNING *", (digest(state),)
            ).fetchone()
        if (
            begun is None or not secret or begun["provider"] != provider
            or begun["expires_at"] < self.now()
            or not hmac.compare_digest(begun["person_secret"], digest(secret))
        ):  # fmt: skip
            raise AppError("SIGN_IN_FAILED", "That sign-in took too long. Try again.", 400)
        try:
            verifier = self.store.unseal(begun["verifier"])
            tokens = kind.redeem(code, verifier, self._redirect(provider), self.now())
        except Refused as error:
            raise AppError("SIGN_IN_FAILED", str(error), 400) from None
        except (SignInNeeded, Unavailable):
            raise AppError(
                "SIGN_IN_FAILED", "The sign-in did not finish. Try again.", 400
            ) from None
        try:
            return self._save_connection(digest(secret), provider, begun["connection_id"], tokens)
        except AppError:
            self._forget_quietly(provider, tokens)
            raise

    def _save_connection(
        self, hashed: bytes, provider: str, connection_id: str | None, tokens: Tokens
    ) -> str:
        now, sealed = self.now(), self.store.seal(asdict(tokens))
        with self.store.open() as db:
            person = db.execute("SELECT id FROM people WHERE secret = ?", (hashed,)).fetchone()
            if person and connection_id:
                again = db.execute(
                    "UPDATE connections SET tokens = ? WHERE id = ? AND person_id = ?",
                    (sealed, connection_id, person["id"]),
                )
                if again.rowcount:
                    db.execute(
                        "UPDATE calendars SET next_check = ?, problem = NULL, failures = 0"
                        " WHERE connection_id = ?",
                        (now, connection_id),
                    )
                    self.wake.set()
                    return connection_id
            if person is None:
                (count,) = db.execute("SELECT count(*) FROM people").fetchone()
                if count >= self.settings.most_people:
                    raise AppError(
                        "SYNC_FULL",
                        "ShiftRun’s server cannot take more calendars right now. "
                        "Use “only in this browser” instead.",
                        503,
                    )
                person_id = db.execute(
                    "INSERT INTO people (secret, seen_at) VALUES (?, ?)", (hashed, now)
                ).lastrowid
            else:
                person_id = person["id"]
            (count,) = db.execute(
                "SELECT count(*) FROM connections WHERE person_id = ?", (person_id,)
            ).fetchone()
            if count >= MOST_CONNECTIONS:
                raise AppError("TOO_MANY", "Disconnect another account first.", 409)
            new = secrets.token_hex(16)
            db.execute(
                "INSERT INTO connections VALUES (?, ?, ?, ?, ?)",
                (new, person_id, provider, sealed, now),
            )
        return new

    def _provider(self, name: str) -> Provider:
        if name not in self.providers:
            raise AppError("SYNC_OFF", "That is not available on this copy of ShiftRun.", 404)
        return self.providers[name]

    def _own_connection(
        self, person: int | None, connection_id: str, provider: str | None = None
    ) -> sqlite3.Row:
        with self.store.open() as db:
            row: sqlite3.Row | None = db.execute(
                "SELECT * FROM connections WHERE id = ? AND person_id = ?", (connection_id, person)
            ).fetchone()
        if row is None or (provider and row["provider"] != provider):
            raise AppError("NOT_CONNECTED", "That calendar account is not connected here.", 404)
        return row

    # ---- what a person follows

    def overview(self, person: int | None) -> list[dict[str, Any]]:
        if person is None:
            return []
        with self.store.open() as db:
            connections = db.execute(
                "SELECT * FROM connections WHERE person_id = ? ORDER BY made_at", (person,)
            ).fetchall()
            calendars = db.execute(
                "SELECT c.* FROM calendars c JOIN connections k ON k.id = c.connection_id"
                " WHERE k.person_id = ?",
                (person,),
            ).fetchall()
        return [
            {
                "id": k["id"],
                "provider": k["provider"],
                "signed_in": k["tokens"] is not None,
                "calendars": [
                    {
                        "id": c["id"],
                        "calendar_id": self.store.unseal(c["remote"])["id"],
                        "instant": c["hook_id"] is not None,
                    }
                    for c in calendars
                    if c["connection_id"] == k["id"]
                ],
            }
            for k in connections
        ]

    def offered(self, person: int | None, connection_id: str) -> list[Remote]:
        """The calendars in this account."""
        row = self._own_connection(person, connection_id)
        kind = self._provider(row["provider"])
        try:
            with self._locks[connection_id]:
                return self._with_access(connection_id, kind, kind.calendars)
        except SignInNeeded:
            self._sign_in_ended(connection_id)
            raise AppError("SIGN_IN_AGAIN", SIGN_IN, 409) from None
        except Refused as error:
            raise AppError("REFUSED", str(error), 502) from None
        except Unavailable:
            raise AppError("UNAVAILABLE", DOWN, 503) from None

    def follow(self, person: int | None, connection_id: str, calendar_id: str) -> str:
        remote = next((r for r in self.offered(person, connection_id) if r.id == calendar_id), None)
        if remote is None:
            raise AppError("NOT_FOUND", "That calendar is not in this account.", 404)
        with self.store.open() as db:
            rows = db.execute(
                "SELECT id, remote FROM calendars WHERE connection_id = ?", (connection_id,)
            ).fetchall()
            for row in rows:
                if self.store.unseal(row["remote"])["id"] == calendar_id:
                    return str(row["id"])
            if len(rows) >= MOST_CALENDARS:
                raise AppError("TOO_MANY", "Disconnect another calendar first.", 409)
            new = secrets.token_hex(16)
            db.execute(
                "INSERT INTO calendars (id, connection_id, remote, next_check) VALUES (?, ?, ?, ?)",
                (new, connection_id, self.store.seal(asdict(remote)), self.now() + CLAIM),
            )
        return new

    def feed(self, person: int | None, calendar_id: str) -> dict[str, Any]:
        """Everything the calendar had when it was last read."""
        row = self._row(calendar_id, person)
        return {
            "provider": row.provider,
            "calendar_id": row.remote.id,
            "name": row.remote.name,
            "first": row.copy.first if row.copy else None,
            "last": row.copy.last if row.copy else None,
            "events": list(row.copy.events.values()) if row.copy else None,
            "checked_at": row.checked_at,
            "problem": row.problem,
            "signed_in": row.tokens is not None,
        }

    def _row(self, calendar_id: str, person: int | None = None, *, anyone: bool = False) -> Row:
        with self.store.open() as db:
            c = db.execute(
                "SELECT c.*, k.provider, k.tokens, k.person_id FROM calendars c"
                " JOIN connections k ON k.id = c.connection_id WHERE c.id = ?",
                (calendar_id,),
            ).fetchone()
        if c is None or not (anyone or c["person_id"] == person):
            raise AppError("NOT_CONNECTED", "That calendar is not connected here.", 404)
        open_ = self.store.unseal
        return Row(
            id=c["id"], connection_id=c["connection_id"], provider=c["provider"],
            tokens=Tokens(**open_(c["tokens"])) if c["tokens"] else None,
            remote=Remote(**open_(c["remote"])),
            copy=Copy(**open_(c["copy"])) if c["copy"] else None,
            checked_at=c["checked_at"], problem=c["problem"], failures=c["failures"],
            hook=Hook(**open_(c["hook"])) if c["hook"] else None,
        )  # fmt: skip

    # ---- reading

    def _with_access[T](
        self, connection_id: str, kind: Provider, ask: Callable[[str], T]
    ) -> T:  # fmt: skip
        """Call `ask` with a token that works, renewing it if needed. Hold the connection's lock:
        each renewal can replace the lasting token, and two at once would lose one."""
        with self.store.open() as db:
            row = db.execute(
                "SELECT tokens FROM connections WHERE id = ?", (connection_id,)
            ).fetchone()
        if row is None or row["tokens"] is None:
            raise SignInNeeded
        tokens = Tokens(**self.store.unseal(row["tokens"]))
        if tokens.expires_at > self.now() + MINUTE:
            try:
                return ask(tokens.access)
            except AccessExpired:
                pass
        tokens = kind.renew(tokens, self.now())
        with self.store.open() as db:
            db.execute(
                "UPDATE connections SET tokens = ? WHERE id = ?",
                (self.store.seal(asdict(tokens)), connection_id),
            )
        try:
            return ask(tokens.access)
        except AccessExpired:
            raise SignInNeeded from None

    def _sign_in_ended(self, connection_id: str) -> None:
        with self.store.open() as db:
            db.execute("UPDATE connections SET tokens = NULL WHERE id = ?", (connection_id,))
            db.execute(
                "UPDATE calendars SET problem = ?, next_check = ? WHERE connection_id = ?",
                (SIGN_IN, NEVER, connection_id),
            )

    def check(self, calendar_id: str) -> None:
        """Read one calendar and keep the result. A failure keeps the copy we have."""
        row = self._row(calendar_id, anyone=True)
        kind = self.providers.get(row.provider)
        if kind is None:  # the operator switched this provider off
            self._reschedule(calendar_id, None, self.now() + DAY)
            return
        with self._locks[row.connection_id]:
            claim = self.now() + CLAIM
            with self.store.open() as db:
                db.execute("UPDATE calendars SET next_check = ? WHERE id = ?", (claim, calendar_id))
            row = self._row(calendar_id, anyone=True)
            first, last = window(self.now())
            try:
                copy = self._with_access(
                    row.connection_id, kind,
                    lambda access: kind.read(access, row.remote, row.copy, first, last),
                )  # fmt: skip
            except SignInNeeded:
                self._sign_in_ended(row.connection_id)
                return
            except (Unavailable, Refused) as error:
                self._failed(row, claim, error)
                return
            except (KeyError, TypeError, ValueError) as error:  # a reply that makes no sense
                # The kind of error only: its text could hold something about a person.
                logger.error("A calendar check failed: %s", type(error).__name__)
                self._failed(row, claim, Unavailable())
                return
            with self.store.open() as db:
                db.execute(
                    "UPDATE calendars SET copy = ?, checked_at = ?, problem = NULL, failures = 0"
                    " WHERE id = ?",
                    (self.store.seal(asdict(copy)), self.now(), calendar_id),
                )
            has_hook = self._keep_hook(row, kind)
            pause = EVERY_WITH_HOOK if has_hook else EVERY
            # Spread out, so that calendars added together are not always checked together.
            self._reschedule(calendar_id, claim, self.now() + pause * random.uniform(0.9, 1.1))

    def _failed(self, row: Row, claim: float, error: Unavailable | Refused) -> None:
        failures = row.failures + 1
        if isinstance(error, Refused):
            pause, problem = float(LONGEST_PAUSE), str(error)
        else:
            pause = min(LONGEST_PAUSE, MINUTE * 2 ** min(failures, 10)) * random.uniform(1, 1.25)
            pause = max(pause, min(error.seconds or 0, DAY))
            problem = DOWN
        with self.store.open() as db:
            db.execute(
                "UPDATE calendars SET problem = ?, failures = ? WHERE id = ?",
                (problem, failures, row.id),
            )
        self._reschedule(row.id, claim, self.now() + pause)

    def _reschedule(self, calendar_id: str, claim: float | None, when: float) -> None:
        """Unless a notice arrived during the check: then the earlier time it set stays."""
        with self.store.open() as db:
            db.execute(
                "UPDATE calendars SET next_check = :when WHERE id = :id"
                " AND (:claim IS NULL OR next_check = :claim)",
                {"when": when, "id": calendar_id, "claim": claim},
            )

    # ---- notices

    def _keep_hook(self, row: Row, kind: Provider) -> bool:
        """Failing here is not a problem worth showing: the schedule still runs."""
        old = row.hook
        if old and old.expires_at > self.now() + DAY:
            return True
        if not self.settings.is_https:
            return False
        address = f"{self.settings.public_url}/api/v1/sync/hooks/{row.provider}"
        secret = secrets.token_urlsafe(32)
        try:
            new = self._with_access(
                row.connection_id, kind,
                lambda access: kind.watch(access, row.remote, old, address, secret, self.now()),
            )  # fmt: skip
        except (Unavailable, Refused, SignInNeeded):
            new = None
        if new is None:
            if old and old.expires_at <= self.now():
                self._drop_hook("id", row.id)
                old = None
            return old is not None
        same = old is not None and old.id == new.id
        with self.store.open() as db:
            db.execute(
                "UPDATE calendars SET hook_id = ?, hook = ?, hook_expires = ?,"
                " hook_secret = CASE WHEN ? THEN hook_secret ELSE ? END WHERE id = ?",
                (new.id, self.store.seal(asdict(new)), new.expires_at, same, digest(secret),
                 row.id),
            )  # fmt: skip
        if old and not same:
            self._unwatch_quietly(row.connection_id, kind, old)
        return True

    def _drop_hook(self, column: str, value: str) -> None:
        assert column in ("id", "hook_id")
        with self.store.open() as db:
            db.execute(
                "UPDATE calendars SET hook_id = NULL, hook = NULL, hook_secret = NULL,"
                f" hook_expires = NULL WHERE {column} = ?",
                (value,),
            )

    def _unwatch_quietly(self, connection_id: str, kind: Provider, hook: Hook) -> None:
        try:
            self._with_access(connection_id, kind, lambda access: kind.unwatch(access, hook))
        except (Unavailable, Refused, SignInNeeded):
            pass  # it runs out by itself within a week

    def notice(self, provider: str, hook_id: str, secret: str, event: str = "changed") -> None:
        """Something changed. Who says so is checked, and what changed is read from the provider."""
        with self.store.open() as db:
            row = db.execute(
                "SELECT c.id, c.hook_secret FROM calendars c JOIN connections k"
                " ON k.id = c.connection_id WHERE c.hook_id = ? AND k.provider = ?",
                (hook_id, provider),
            ).fetchone()
            if row is None or not hmac.compare_digest(row["hook_secret"], digest(secret)):
                return
            if event == "removed":
                db.execute(
                    "UPDATE calendars SET hook_id = NULL, hook = NULL, hook_secret = NULL,"
                    " hook_expires = NULL WHERE id = ?",
                    (row["id"],),
                )
            elif event == "renew":
                hook = db.execute("SELECT hook FROM calendars WHERE id = ?", (row["id"],))
                old = self.store.unseal(hook.fetchone()["hook"])
                db.execute(
                    "UPDATE calendars SET hook = ? WHERE id = ?",
                    (self.store.seal(old | {"expires_at": self.now() + 1}), row["id"]),
                )
            db.execute(
                "UPDATE calendars SET next_check = min(next_check, ?) WHERE id = ?",
                (self.now(), row["id"]),
            )
        self.wake.set()

    # ---- leaving

    def unfollow(self, person: int | None, calendar_id: str) -> None:
        row = self._row(calendar_id, person)
        with self.store.open() as db:
            (others,) = db.execute(
                "SELECT count(*) FROM calendars WHERE connection_id = ? AND id != ?",
                (row.connection_id, calendar_id),
            ).fetchone()
        if not others:
            self.disconnect(person, row.connection_id)
            return
        with self._locks[row.connection_id]:
            kind = self.providers.get(row.provider)
            if row.hook and kind:
                self._unwatch_quietly(row.connection_id, kind, row.hook)
            with self.store.open() as db:
                db.execute("DELETE FROM calendars WHERE id = ?", (calendar_id,))

    def disconnect(self, person: int | None, connection_id: str) -> bool:
        """Delete everything held for this account, whether or not the provider can be reached.
        Returns whether the permission was handed back too."""
        connection = self._own_connection(person, connection_id)
        with self._locks[connection_id]:
            connection = self._own_connection(person, connection_id)
            kind = self.providers.get(connection["provider"])
            handed_back = False
            if kind and connection["tokens"]:
                with self.store.open() as db:
                    ids = [
                        r["id"] for r in db.execute(
                            "SELECT id FROM calendars WHERE connection_id = ?", (connection_id,)
                        )
                    ]  # fmt: skip
                for calendar_id in ids:
                    hook = self._row(calendar_id, anyone=True).hook
                    if hook:
                        self._unwatch_quietly(connection_id, kind, hook)
                fresh = self._own_connection(person, connection_id)["tokens"]
                if fresh:
                    tokens = Tokens(**self.store.unseal(fresh))
                    handed_back = self._forget_quietly(connection["provider"], tokens)
            with self.store.open() as db:
                db.execute("DELETE FROM connections WHERE id = ?", (connection_id,))
                db.execute(
                    "DELETE FROM people WHERE id = ? AND NOT EXISTS"
                    " (SELECT 1 FROM connections WHERE person_id = people.id)",
                    (person,),
                )
        self._locks.pop(connection_id, None)
        return handed_back

    def _forget_quietly(self, provider: str, tokens: Tokens) -> bool:
        try:
            self.providers[provider].forget(tokens)
        except (Unavailable, Refused):
            return False
        return provider == "google"

    def forget_person(self, person: int | None) -> None:
        with self.store.open() as db:
            ids = [
                r["id"]
                for r in db.execute("SELECT id FROM connections WHERE person_id = ?", (person,))
            ]
        for connection_id in ids:
            self.disconnect(person, connection_id)

    # ---- the clock

    def tidy(self) -> None:
        """Forget people who stopped coming, and sign-ins that never chose a calendar."""
        now = self.now()
        with self.store.open() as db:
            db.execute("DELETE FROM sign_ins WHERE expires_at < ?", (now,))
            old = db.execute(
                "SELECT k.id, k.person_id FROM connections k JOIN people p ON p.id = k.person_id"
                " WHERE p.seen_at < ? OR (k.made_at < ? AND NOT EXISTS"
                " (SELECT 1 FROM calendars WHERE connection_id = k.id))",
                (now - FORGET_AFTER, now - DAY),
            ).fetchall()
        for row in old:
            self.disconnect(row["person_id"], row["id"])

    def run_due(self) -> int:
        """Check every calendar whose time has come. Returns how many there were."""
        if self.now() >= self._next_tidy:
            self._next_tidy = self.now() + HOUR
            self.tidy()
        with self.store.open() as db:
            due = [
                r["id"] for r in db.execute(
                    "SELECT id FROM calendars WHERE next_check <= ? ORDER BY next_check LIMIT 50",
                    (self.now(),),
                )
            ]  # fmt: skip
        for calendar_id in due:
            if self.stopping.is_set():
                break
            try:
                self.check(calendar_id)
            except AppError:
                pass  # disconnected a moment ago
            except Exception as error:
                logger.error("A calendar check failed: %s", type(error).__name__)
                self._reschedule(calendar_id, None, self.now() + HOUR)
        return len(due)

    def _run(self) -> None:
        while not self.stopping.is_set():
            self.wake.clear()
            try:
                self.run_due()
            except Exception as error:
                logger.error("The calendar service had a problem: %s", type(error).__name__)
            self.wake.wait(TICK)

    def start(self) -> None:
        Thread(target=self._run, daemon=True, name="calendar-sync").start()

    def stop(self) -> None:
        self.stopping.set()
        self.wake.set()
