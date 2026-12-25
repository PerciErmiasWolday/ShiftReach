"""/api/v1/sync. Who is asking is known only by a random cookie, set when someone first connects."""

import json
import secrets
from datetime import UTC, datetime
from typing import Annotated, Any
from urllib.parse import urlencode

from fastapi import APIRouter, Cookie, Depends, Request, Response
from fastapi.responses import PlainTextResponse, RedirectResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from app.errors import AppError
from app.sync.service import SyncService
from app.sync.settings import from_environment

router = APIRouter(prefix="/api/v1/sync")
COOKIE = "shiftrun_sync"
COOKIE_DAYS = 365
MOST_NOTICE_BYTES = 256_000
JUST_NOW = 5  # seconds. Pressing the button repeatedly does not reach the provider

settings = from_environment()
_service = SyncService(settings) if settings else None


def running() -> SyncService | None:
    return _service


def required(service: Annotated[SyncService | None, Depends(running)]) -> SyncService:
    if service is None:
        raise AppError("SYNC_OFF", "That is not available on this copy of ShiftRun.", 404)
    return service


Service = Annotated[SyncService, Depends(required)]
Secret = Annotated[str | None, Cookie(alias=COOKIE)]


def person(service: Service, secret: Secret = None) -> int | None:
    return service.person(secret)


Person = Annotated[int | None, Depends(person)]


class FollowedOut(BaseModel):
    id: str
    calendar_id: str
    instant: bool  # the provider tells us about changes


class ConnectionOut(BaseModel):
    id: str
    provider: str
    signed_in: bool
    calendars: list[FollowedOut]


class OverviewOut(BaseModel):
    providers: list[str]  # empty: this copy of ShiftRun does not offer it
    connections: list[ConnectionOut]


class FeedOut(BaseModel):
    provider: str
    calendar_id: str
    name: str
    first: str | None
    last: str | None
    events: list[dict[str, Any]] | None  # None: never read yet
    checked_at: datetime | None
    problem: str | None
    signed_in: bool


class ConnectIn(BaseModel):
    connection_id: str | None = Field(None, max_length=64)  # to sign in again


class FollowIn(BaseModel):
    calendar_id: str = Field(max_length=1100)


@router.get("")
def overview(
    service: Annotated[SyncService | None, Depends(running)], secret: Secret = None
) -> OverviewOut:
    if service is None:
        return OverviewOut(providers=[], connections=[])
    found = service.overview(service.person(secret))
    return OverviewOut.model_validate({"providers": list(service.providers), "connections": found})


@router.post("/connect/{provider}")
def connect(
    provider: str, body: ConnectIn, service: Service, response: Response, secret: Secret = None
) -> dict[str, str]:
    # A cookie nobody is known by is replaced, so that no one can plant one and share the account.
    if not secret or service.person(secret) is None:
        secret = secrets.token_urlsafe(32)
    url = service.start_sign_in(secret, provider, body.connection_id)
    response.set_cookie(
        COOKIE, secret, max_age=COOKIE_DAYS * 86400, path="/api/v1/sync", httponly=True,
        secure=service.settings.is_https,
        samesite="lax",  # it has to come along when the provider sends the person back
    )  # fmt: skip
    return {"url": url}


@router.get("/callback/{provider}")
def callback(
    provider: str, service: Service, state: str = "", code: str = "", secret: Secret = None
) -> RedirectResponse:
    """Where Google or Microsoft sends the person back to. Always ends on a page of the app."""
    if not code:
        answer = {"sync": "refused"}
    else:
        try:
            answer = {"connected": service.finish_sign_in(secret, provider, state, code)}
        except AppError as error:
            answer = {"sync": "full" if error.code == "SYNC_FULL" else "failed"}
    return RedirectResponse(f"/import?{urlencode(answer)}", 303)


@router.get("/connections/{connection_id}/calendars")
def offered(connection_id: str, service: Service, who: Person) -> list[dict[str, str]]:
    return [{"id": r.id, "name": r.name} for r in service.offered(who, connection_id)]


@router.post("/connections/{connection_id}/calendars")
def follow(connection_id: str, body: FollowIn, service: Service, who: Person) -> dict[str, str]:
    new = service.follow(who, connection_id, body.calendar_id)
    service.check(new)
    return {"id": new}


@router.delete("/connections/{connection_id}")
def disconnect(connection_id: str, service: Service, who: Person) -> dict[str, bool]:
    return {"handed_back": service.disconnect(who, connection_id)}


@router.get("/calendars/{calendar_id}")
def feed(calendar_id: str, service: Service, who: Person) -> FeedOut:
    found = service.feed(who, calendar_id)
    at = found.pop("checked_at")
    return FeedOut(**found, checked_at=datetime.fromtimestamp(at, UTC) if at else None)


@router.post("/calendars/{calendar_id}/check")
def check(calendar_id: str, service: Service, who: Person) -> FeedOut:
    known = service.feed(who, calendar_id)  # refuses anyone else's
    if known["problem"] or service.now() - (known["checked_at"] or 0) > JUST_NOW:
        service.check(calendar_id)
    return feed(calendar_id, service, who)


@router.delete("/calendars/{calendar_id}")
def unfollow(calendar_id: str, service: Service, who: Person) -> dict[str, bool]:
    service.unfollow(who, calendar_id)
    return {"deleted": True}


@router.delete("")
def forget(service: Service, who: Person, response: Response) -> dict[str, bool]:
    service.forget_person(who)
    response.delete_cookie(COOKIE, path="/api/v1/sync")
    return {"deleted": True}


# ---- notices from the providers. Anyone can call these, so they never say what they know.


@router.post("/hooks/google", status_code=204)
def google_notice(request: Request, service: Service) -> None:
    given = request.headers
    if given.get("x-goog-resource-state") != "sync":  # "sync" only says that notices start
        service.notice(
            "google", given.get("x-goog-channel-id", ""), given.get("x-goog-channel-token", "")
        )


LIFECYCLE = {"subscriptionRemoved": "removed", "reauthorizationRequired": "renew"}


@router.post("/hooks/microsoft")
async def microsoft_notice(request: Request, service: Service) -> Response:
    token = request.query_params.get("validationToken")
    if token is not None:  # Microsoft checking that this address is ours
        return PlainTextResponse(token[:4000])
    body = b""
    async for part in request.stream():
        body += part
        if len(body) > MOST_NOTICE_BYTES:
            return Response(status_code=413)
    try:
        notices = json.loads(body)["value"]
        found = {
            (str(n["subscriptionId"]), str(n["clientState"]),
             LIFECYCLE.get(str(n.get("lifecycleEvent")), "changed"))
            for n in notices[:1000]
        }  # fmt: skip
    except (ValueError, KeyError, TypeError):
        return Response(status_code=400)
    for hook_id, secret, event in found:
        await run_in_threadpool(service.notice, "microsoft", hook_id, secret, event)
    return Response(status_code=202)
