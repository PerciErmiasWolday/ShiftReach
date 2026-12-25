"""Serving the built pages, and the protections every reply gets."""

import os

from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse, Response
from starlette.staticfiles import StaticFiles
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# The largest honest request is two copies of a full plan, for a what-if.
MOST_BYTES = 8_000_000
MICROSOFT_NOTICES = "/api/v1/sync/hooks/microsoft"

# Google and Microsoft are here only for sign-in and calendars, called straight from the browser.
PAGE_POLICY = "; ".join(
    [
        "default-src 'self'",
        "script-src 'self' https://accounts.google.com/gsi/client",
        "connect-src 'self' https://www.googleapis.com https://accounts.google.com/gsi/"
        " https://login.microsoftonline.com https://graph.microsoft.com",
        "frame-src https://accounts.google.com/gsi/",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)
HEADERS = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "geolocation=(), camera=(), microphone=()",
    "cross-origin-opener-policy": "same-origin-allow-popups",  # signing in is a pop-up
    # Browsers ignore this on plain HTTP, so it does no harm on localhost.
    "strict-transport-security": "max-age=31536000",
    "x-robots-tag": "noindex",  # an invited beta, not something to find in a search
}


class Guard:
    """Refuses oversized requests before they are read, and adds security headers to replies."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        given = dict(scope["headers"])
        length = given.get(b"content-length", b"0")
        too_big = not length.isdigit() or int(length) > MOST_BYTES
        # Microsoft may not say how long its notices are. That page counts for itself.
        unknown = b"transfer-encoding" in given and scope["path"] != MICROSOFT_NOTICES
        if too_big or unknown:
            reply = JSONResponse(
                {"code": "TOO_LARGE", "message": "That is more than ShiftRun can take at once."},
                413,
            )
            await reply(scope, receive, send)
            return

        private = scope["path"].startswith("/api/")

        async def with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                extra = HEADERS | ({"cache-control": "no-store"} if private else {})
                message["headers"] = [
                    *message["headers"],
                    *((k.encode(), v.encode()) for k, v in extra.items()),
                ]
            await send(message)

        await self.app(scope, receive, with_headers)


class SinglePageApp(StaticFiles):
    """The built frontend. Addresses like /schedule are pages inside index.html, not files."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        if path == ".":
            path = "index.html"
        try:
            response = await super().get_response(path, scope)
        except HTTPException as error:
            is_page = not path.startswith("api") and "." not in os.path.basename(path)
            if error.status_code != 404 or not is_page:
                raise
            path = "index.html"
            response = await super().get_response(path, scope)
        # Files in assets/ carry a hash of their content in the name, so they never change.
        forever = path.startswith("assets/")
        response.headers["cache-control"] = (
            "public, max-age=31536000, immutable" if forever else "no-cache"
        )
        response.headers["content-security-policy"] = PAGE_POLICY
        return response
