"""Runs the real backend inside a browser tab, for the demo.

This is app.main itself, asked through the same interface a web server uses. So every rule about
pay, clashes and trips is the one in backend/app, and nothing is written twice. Two things differ:
  * a browser gives Python no threads, so questions are answered one after another;
  * the calendar service needs a server and sign-ins, so it is left out and reports itself as off.
"""

import os
import sys
from types import ModuleType
from typing import Any

os.environ.setdefault("SHIFTREACH_DATA_DIR", "/shiftrun/data")
# One visitor on their own device. The limits protect a shared server.
os.environ.setdefault("SHIFTREACH_REQUESTS_PER_MINUTE", "100000")
os.environ.setdefault("SHIFTREACH_MOST_SECONDS", "120")

import anyio.to_thread
from fastapi import APIRouter


async def _here(function: Any, *args: Any, **_: Any) -> Any:
    return function(*args)


def _without_calendar_service() -> None:
    off = ModuleType("app.sync.api")
    router = APIRouter(prefix="/api/v1/sync")

    @router.get("")
    def overview() -> dict[str, list[str]]:
        return {"providers": [], "connections": []}

    off.router = router  # type: ignore[attr-defined]
    off.running = lambda: None  # type: ignore[attr-defined]
    sys.modules["app.sync.api"] = off


anyio.to_thread.run_sync = _here  # type: ignore[assignment]
_without_calendar_service()

from app.main import app  # noqa: E402


async def answer(method: str, path: str, body: str = "") -> tuple[int, str]:
    """`path` starts with /api/v1 and may carry a query. Returns the status and the JSON text."""
    path, _, query = path.partition("?")
    question = body.encode()
    status, parts = 500, []

    async def receive() -> dict[str, Any]:
        return {"type": "http.request", "body": question, "more_body": False}

    async def send(message: Any) -> None:
        nonlocal status
        if message["type"] == "http.response.start":
            status = message["status"]
        else:
            parts.append(message.get("body", b""))

    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method,
        "scheme": "https", "path": path, "raw_path": path.encode(), "root_path": "",
        "query_string": query.encode(), "client": ("127.0.0.1", 0), "server": ("demo", 443),
        "headers": [
            (b"host", b"demo"), (b"content-type", b"application/json"),
            (b"content-length", str(len(question)).encode()),
        ],
    }  # fmt: skip
    try:
        await app(scope, receive, send)
    except Exception:  # Starlette answers with a 500 first, then raises for the server's log.
        if not parts:
            raise
    return status, b"".join(parts).decode()
