"""Keeping one visitor, or one hard question, from using up the server.

Limits set by environment variables:
  * how many requests one visitor may send in a minute;
  * how many questions are worked out at once, with a short queue behind them;
  * how long one question may take.

How much one answer may contain is fixed.

Visitors are told apart by network address. Addresses are held in memory for a minute or so and are
never written anywhere.
"""

import asyncio
import ipaddress
import os
import time
from collections.abc import MutableMapping, Sized
from contextvars import ContextVar
from typing import Any

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.errors import AppError

MOST_VISITORS = 20_000  # remembered at once
WAITING = 32  # questions allowed to queue
UPLOAD_SECONDS = 20  # to receive a question
QUEUE_SECONDS = 10  # to wait for a turn
MOST_FOUND = 10_000  # occurrences, clashes or trips in one answer. A busy six weeks has hundreds


def setting(name: str, default: int, least: int = 1) -> int:
    """A whole number from the environment. A typo stops the server instead of being ignored."""
    text = os.environ.get(name, "").strip()
    if not text:
        return default
    if not text.isdigit() or int(text) < least:
        raise SystemExit(f"{name} must be a whole number of at least {least}.")
    return int(text)


# ---- time spent on one question

_deadline: ContextVar[float | None] = ContextVar("deadline", default=None)


def check_time() -> None:
    """Called inside every long loop. Does nothing outside a request."""
    deadline = _deadline.get()
    if deadline is not None and time.monotonic() > deadline:
        raise AppError(
            "TOO_LONG",
            "That took too long to work out, so it was stopped. Nothing was changed. "
            "Try again in a minute, or ask about fewer shifts or changes.",
            status=503,
        )


def check_size(found: Sized) -> None:
    """Called where a list can grow with the square of the plan: a few hundred items all at the
    same time make millions of clashes, which would fill the memory long before time runs out."""
    if len(found) > MOST_FOUND:
        raise AppError(
            "TOO_MUCH",
            "That is more than ShiftRun can work out at once. Look for items that were added many "
            "times, and delete the extra ones under Schedule.",
            status=422,
        )


# ---- requests per visitor


class Allowance:
    """A bucket per visitor that holds a minute's worth and refills steadily."""

    def __init__(self, per_minute: int) -> None:
        self.most = float(per_minute)
        self.per_second = per_minute / 60
        self.buckets: MutableMapping[str, tuple[float, float]] = {}

    def wait_for(self, visitor: str, now: float) -> float:
        """Uses one request. Returns 0, or how many seconds until there is one to use."""
        left, then = self.buckets.pop(visitor, (self.most, now))
        left = min(self.most, left + max(0.0, now - then) * self.per_second)
        allowed = left >= 1
        self.buckets[visitor] = (left - 1 if allowed else left, now)
        # Oldest first, since every visit moves its bucket to the end. A bucket untouched for a
        # minute is full again, the same as having none.
        for old, (_, seen) in list(self.buckets.items())[:2]:
            if now - seen > 60 or len(self.buckets) > MOST_VISITORS:
                del self.buckets[old]
        return 0 if allowed else (1 - left) / self.per_second


def visitor_of(scope: Scope, header: str | None) -> str:
    """The address the request came from.

    Behind a proxy that is the proxy's own, so name the header the proxy puts the real one in. The
    last value is the one the proxy added; anything before it was sent by the visitor.
    """
    address = scope["client"][0] if scope.get("client") else ""
    if header:
        given = [v for k, v in scope["headers"] if k == header.lower().encode()]
        if given:
            address = given[-1].decode("latin-1").split(",")[-1].strip()
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return "unknown"
    # One household or phone is given a whole /64 of IPv6 addresses.
    return str(ipaddress.ip_network((ip, 64), strict=False)) if ip.version == 6 else str(ip)


def refusal(status: int, code: str, message: str, seconds: float) -> JSONResponse:
    wait = str(max(1, round(seconds + 0.5)))
    return JSONResponse({"code": code, "message": message}, status, {"retry-after": wait})


class Limits:
    """Applies to /api/ only. Checks of the server's health are never refused."""

    def __init__(
        self, app: ASGIApp, *, per_minute: int, at_once: int, seconds: int, header: str | None
    ) -> None:
        self.app = app
        self.allowance = Allowance(per_minute)
        self.turns = asyncio.Semaphore(at_once)
        self.places = at_once + WAITING
        self.seconds = seconds
        self.header = header

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope.get("path", "")
        if scope["type"] != "http" or not path.startswith("/api/") or "/health" in path:
            await self.app(scope, receive, send)
            return
        wait = self.allowance.wait_for(visitor_of(scope, self.header), time.monotonic())
        if wait:
            reply = refusal(
                429,
                "TOO_MANY_REQUESTS",
                "That was a lot of questions at once. Wait a few seconds and try again. "
                "Your schedule is still saved in this browser.",
                wait,
            )
            await reply(scope, receive, send)
            return
        # Turns are for working things out. Waiting for Google or Microsoft must not use them up.
        if scope["method"] != "POST" or path.startswith("/api/v1/sync"):
            await self.app(scope, receive, send)
            return
        if self.places == 0:
            await self._busy(scope, receive, send)
            return
        self.places -= 1
        try:
            await self._take_turn(scope, receive, send)
        finally:
            self.places += 1

    async def _busy(self, scope: Scope, receive: Receive, send: Send) -> None:
        reply = refusal(
            503, "BUSY", "ShiftRun is busy right now. Try again in a few seconds.", 5
        )  # fmt: skip
        await reply(scope, receive, send)

    async def _take_turn(self, scope: Scope, receive: Receive, send: Send) -> None:
        # Read the question first, so that a slow connection does not hold a turn.
        try:
            async with asyncio.timeout(UPLOAD_SECONDS):
                body = await _read(receive)
        except TimeoutError:
            reply = refusal(408, "TOO_SLOW", "Your connection is too slow. Try again.", 5)
            await reply(scope, receive, send)
            return
        if body is None:
            return  # the visitor left
        try:
            async with asyncio.timeout(QUEUE_SECONDS):
                await self.turns.acquire()
        except TimeoutError:
            await self._busy(scope, receive, send)
            return

        given = False

        async def replay() -> Message:
            nonlocal given
            if given:
                return await receive()
            given = True
            return {"type": "http.request", "body": body, "more_body": False}

        token = _deadline.set(time.monotonic() + self.seconds)
        try:
            await self.app(scope, replay, send)
        finally:
            _deadline.reset(token)
            self.turns.release()


async def _read(receive: Receive) -> bytes | None:
    parts = []
    while True:
        message = await receive()
        if message["type"] == "http.disconnect":
            return None
        parts.append(message.get("body", b""))
        if not message.get("more_body"):
            return b"".join(parts)


def from_environment() -> dict[str, Any]:
    return {
        "per_minute": setting("SHIFTREACH_REQUESTS_PER_MINUTE", 240, least=10),
        "at_once": setting("SHIFTREACH_AT_ONCE", 4),
        "seconds": setting("SHIFTREACH_MOST_SECONDS", 20),
        "header": os.environ.get("SHIFTREACH_VISITOR_HEADER", "").strip() or None,
    }
