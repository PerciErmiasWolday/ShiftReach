"""Google Calendar and Microsoft Graph, read-only, following their public documentation.

Everything that can go wrong is turned into one of four errors, so the service has one set of rules
for both. An error is never mistaken for an empty calendar.
"""

import secrets
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import quote, urlencode, urlsplit

import httpx

from app.sync.settings import Client

MOST_EVENTS = 5000
Item = dict[str, Any]


class SignInNeeded(Exception):
    """The permission ended or was taken back. Only the person can fix it."""


class AccessExpired(Exception):
    """The short-lived token ran out. Renew it and try again."""


class Unavailable(Exception):
    """Try again later."""

    def __init__(self, seconds: float | None = None) -> None:
        super().__init__("not available")
        self.seconds = seconds


class Refused(Exception):
    """Trying again will not help until something changes. The message is for the person."""


class StartOver(Exception):
    """The provider no longer knows our place in its list of changes."""


@dataclass
class Tokens:
    access: str
    expires_at: float
    refresh: str


@dataclass
class Remote:
    id: str
    name: str
    is_default: bool = False


@dataclass
class Copy:
    """Everything the calendar has between two dates, and our place in its list of changes."""

    first: str
    last: str
    marker: str | None = None
    events: dict[str, Item] = field(default_factory=dict)


@dataclass
class Hook:
    """A promise from the provider to tell us about changes."""

    id: str
    expires_at: float
    resource: str = ""


class Provider(ABC):
    name: str
    scopes: list[str]
    sign_in_page: str
    token_url: str
    extra: dict[str, str]
    allowed_host: str

    def __init__(self, client: Client, http: httpx.Client) -> None:
        self.client = client
        self.http = http

    # ---- signing in

    def sign_in_url(self, redirect: str, state: str, challenge: str) -> str:
        return f"{self.sign_in_page}?" + urlencode(
            {
                "client_id": self.client.id,
                "redirect_uri": redirect,
                "response_type": "code",
                "scope": " ".join(self.scopes),
                "state": state,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                **self.extra,
            }
        )

    def redeem(self, code: str, verifier: str, redirect: str, now: float) -> Tokens:
        reply = self._token(
            {
                "grant_type": "authorization_code",
                "code": code,
                "code_verifier": verifier,
                "redirect_uri": redirect,
            }
        )
        self.check_scopes(str(reply.get("scope", "")).split())
        if not reply.get("refresh_token"):
            raise Refused("The sign-in worked, but gave no lasting access. Try again.")
        return self._tokens(reply, "", now)

    def renew(self, tokens: Tokens, now: float) -> Tokens:
        reply = self._token({"grant_type": "refresh_token", "refresh_token": tokens.refresh})
        return self._tokens(reply, tokens.refresh, now)

    def check_scopes(self, granted: list[str]) -> None:
        return

    def _tokens(self, reply: Item, refresh: str, now: float) -> Tokens:
        lasts = float(reply.get("expires_in", 3600))
        return Tokens(reply["access_token"], now + lasts, reply.get("refresh_token") or refresh)

    def _token(self, form: dict[str, str]) -> Item:
        form = {**form, "client_id": self.client.id, "client_secret": self.client.secret}
        reply = self._send("POST", self.token_url, data=form)
        if reply.is_success:
            body = _json(reply)
            if not body.get("access_token"):
                raise Unavailable
            return body
        if reply.status_code == 429 or reply.status_code >= 500:
            raise Unavailable(_wait(reply))
        error = _json(reply).get("error")
        if error in ("invalid_client", "unauthorized_client"):
            raise Refused("This copy of ShiftRun is not set up correctly. Tell whoever runs it.")
        if error in ("invalid_grant", "interaction_required", "consent_required", "login_required"):
            raise SignInNeeded
        raise Unavailable  # do not throw a sign-in away over an answer we do not know

    # ---- requests

    def _send(self, method: str, url: str, **more: Any) -> httpx.Response:
        try:
            return self.http.request(method, url, **more)
        except httpx.HTTPError:
            raise Unavailable from None

    def call(self, access: str, method: str, url: str, **more: Any) -> Item:
        # Some addresses come from the provider's own replies. The token must not follow them away.
        if urlsplit(url)[:2] != ("https", self.allowed_host):
            raise Unavailable
        headers = {"authorization": f"Bearer {access}", **more.pop("headers", {})}
        reply = self._send(method, url, headers=headers, **more)
        if reply.is_success:
            return _json(reply)
        body = _json(reply).get("error")
        error = body if isinstance(body, dict) else {}
        reasons = {str(error.get("code"))} | {
            str(e.get("reason")) for e in error.get("errors", []) if isinstance(e, dict)
        }
        if reply.status_code == 401:
            raise AccessExpired
        lost = {"syncStateNotFound", "resyncRequired", "SyncStateNotFound", "fullSyncRequired"}
        if reply.status_code == 410 or reasons & lost:
            raise StartOver
        busy = {"rateLimitExceeded", "userRateLimitExceeded"}
        if reply.status_code in (408, 429) or reply.status_code >= 500 or reasons & busy:
            raise Unavailable(_wait(reply))
        if "accessNotConfigured" in reasons:
            raise Refused(
                "The Google Calendar API is not turned on for this copy of ShiftRun. "
                "Tell whoever runs it."
            )
        if reply.status_code == 404:
            raise Refused("That calendar is gone, or this account can no longer open it.")
        raise Refused("The calendar could not be opened with this sign-in.")

    @abstractmethod
    def forget(self, tokens: Tokens) -> None: ...

    @abstractmethod
    def calendars(self, access: str) -> list[Remote]: ...

    @abstractmethod
    def read(self, access: str, remote: Remote, old: Copy | None, first: date, last: date) -> Copy:
        """The calendar as it is now. `old` lets it ask only for what changed since."""

    @abstractmethod
    def watch(
        self, access: str, remote: Remote, old: Hook | None, address: str, secret: str, now: float
    ) -> Hook | None:
        """Ask to be told about changes. None if the provider does not offer it here. If the reply
        has the old id, the old one was extended and its secret still counts."""

    @abstractmethod
    def unwatch(self, access: str, hook: Hook) -> None: ...


def _json(reply: httpx.Response) -> Item:
    try:
        body = reply.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def _wait(reply: httpx.Response) -> float | None:
    """Retry-After is a number of seconds or a date."""
    text = reply.headers.get("retry-after", "")
    if text.isdigit():
        return float(text)
    try:
        return max(0.0, (parsedate_to_datetime(text) - datetime.now(UTC)).total_seconds())
    except (ValueError, TypeError):
        return None


def _keep(item: Item, names: tuple[str, ...]) -> Item:
    return {name: item[name] for name in names if item.get(name) is not None}


def _same_window(old: Copy | None, first: date, last: date) -> bool:
    return old is not None and (old.first, old.last) == (first.isoformat(), last.isoformat())


class Google(Provider):
    name = "google"
    scopes = [
        "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
        "https://www.googleapis.com/auth/calendar.events.readonly",
    ]
    sign_in_page = "https://accounts.google.com/o/oauth2/v2/auth"
    token_url = "https://oauth2.googleapis.com/token"
    # "consent": otherwise a second sign-in comes without the lasting token.
    extra = {"access_type": "offline", "prompt": "consent"}
    allowed_host = "www.googleapis.com"
    api = "https://www.googleapis.com/calendar/v3"
    parts = ("id", "summary", "location", "recurringEventId", "originalStartTime", "start", "end")

    def check_scopes(self, granted: list[str]) -> None:
        if not set(self.scopes) <= set(granted):
            raise Refused("ShiftRun needs both boxes ticked to read your calendars.")

    def forget(self, tokens: Tokens) -> None:
        reply = self._send(
            "POST", "https://oauth2.googleapis.com/revoke", data={"token": tokens.refresh}
        )
        if reply.status_code == 429 or reply.status_code >= 500:
            raise Unavailable

    def _pages(self, access: str, path: str, query: dict[str, str]) -> tuple[list[Item], Item]:
        items: list[Item] = []
        page: dict[str, str] = {}
        while True:
            reply = self.call(access, "GET", self.api + path, params=query | page)
            items += reply.get("items", [])
            if len(items) > MOST_EVENTS:
                raise Refused("That calendar has too many events in the next six months.")
            if not reply.get("nextPageToken"):
                return items, reply
            page = {"pageToken": reply["nextPageToken"]}

    def calendars(self, access: str) -> list[Remote]:
        items, _ = self._pages(
            access,
            "/users/me/calendarList",
            {
                "maxResults": "250",
                "fields": "nextPageToken,items(id,summary,summaryOverride,primary)",
            },
        )
        return [
            Remote(
                i["id"], i.get("summaryOverride") or i.get("summary") or "Calendar",
                bool(i.get("primary")),
            ) for i in items
        ]  # fmt: skip

    def read(self, access: str, remote: Remote, old: Copy | None, first: date, last: date) -> Copy:
        path = f"/calendars/{quote(remote.id, safe='')}/events"
        query = {
            "singleEvents": "true",
            "showDeleted": "true",
            "maxResults": "2500",
            "fields": f"nextPageToken,nextSyncToken,items(status,{','.join(self.parts)})",
        }
        if old and old.marker and _same_window(old, first, last):
            try:
                items, end = self._pages(access, path, query | {"syncToken": old.marker})
                merged = self._merge(old, items)
                if merged is not None:
                    return Copy(old.first, old.last, end.get("nextSyncToken"), merged)
            except StartOver:
                pass
        items, end = self._pages(
            access,
            path,
            # Both ends are generous. The comparison trims by local date.
            query | {
                "timeMin": f"{first}T00:00:00Z",
                "timeMax": f"{last + timedelta(days=1)}T23:59:59Z",
            },
        )  # fmt: skip
        events = {
            i["id"]: _keep(i, self.parts) for i in items if i.get("status") != "cancelled"
        }  # fmt: skip
        return Copy(first.isoformat(), last.isoformat(), end.get("nextSyncToken"), events)

    def _merge(self, old: Copy, items: list[Item]) -> dict[str, Item] | None:
        """None when a series is involved: how its dates are reported is not spelled out, so the
        whole range is read again instead of guessing."""
        series = {e["recurringEventId"] for e in old.events.values() if "recurringEventId" in e}
        events = dict(old.events)
        for item in items:
            known = events.get(item["id"], {})
            if "recurringEventId" in item or "recurringEventId" in known or item["id"] in series:
                return None
            if item.get("status") == "cancelled":
                events.pop(item["id"], None)
            else:
                events[item["id"]] = _keep(item, self.parts)
        return events if len(events) <= MOST_EVENTS else None

    def watch(
        self, access: str, remote: Remote, old: Hook | None, address: str, secret: str, now: float
    ) -> Hook | None:
        # Google's channels cannot be extended. A new one replaces the old one.
        reply = self.call(
            access,
            "POST",
            f"{self.api}/calendars/{quote(remote.id, safe='')}/events/watch",
            json={
                "id": secrets.token_hex(24),
                "type": "web_hook",
                "address": address,
                "token": secret,
                "params": {"ttl": "604800"},
            },
        )
        expires = float(reply.get("expiration") or (now + 604800) * 1000) / 1000
        return Hook(reply["id"], expires, str(reply.get("resourceId", "")))

    def unwatch(self, access: str, hook: Hook) -> None:
        self.call(
            access,
            "POST",
            f"{self.api}/channels/stop",
            json={"id": hook.id, "resourceId": hook.resource},
        )


class Microsoft(Provider):
    name = "microsoft"
    # Being told about changes needs Calendars.Read. Calendars.ReadBasic is not enough for it.
    scopes = ["offline_access", "https://graph.microsoft.com/Calendars.Read"]
    sign_in_page = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
    token_url = "https://login.microsoftonline.com/common/oauth2/v2.0/token"
    extra = {"response_mode": "query", "prompt": "select_account"}
    allowed_host = "graph.microsoft.com"
    api = "https://graph.microsoft.com/v1.0"
    parts = (
        "id", "subject", "location", "start", "end", "isAllDay", "isCancelled", "seriesMasterId",
        "originalStart",
    )  # fmt: skip
    # Ids that stay the same when an event is moved between folders.
    prefer = {"prefer": 'IdType="ImmutableId", outlook.timezone="UTC"'}

    def forget(self, tokens: Tokens) -> None:
        """Microsoft documents no way for an app to hand one permission back. Deleting the token
        ends our access; the person can also remove ShiftRun in their account."""

    def _pages(self, access: str, url: str, query: dict[str, str] | None) -> tuple[list[Item], str]:
        items: list[Item] = []
        while True:
            reply = self.call(access, "GET", url, headers=self.prefer, params=query)
            items += reply.get("value", [])
            if len(items) > MOST_EVENTS:
                raise Refused("That calendar has too many events in the next six months.")
            if not reply.get("@odata.nextLink"):
                return items, str(reply.get("@odata.deltaLink", ""))
            url, query = reply["@odata.nextLink"], None  # the link holds the whole question

    def calendars(self, access: str) -> list[Remote]:
        items, _ = self._pages(access, f"{self.api}/me/calendars", {"$top": "100"})
        return [
            Remote(i["id"], i.get("name") or "Calendar", bool(i.get("isDefaultCalendar")))
            for i in items
        ]

    def read(self, access: str, remote: Remote, old: Copy | None, first: date, last: date) -> Copy:
        """Microsoft documents its list of changes for the default calendar only, and it always
        carries whole events, texts and guests included. So it is used just to learn whether
        anything changed, and the few fields we need are then read the ordinary way."""
        window = {
            "startDateTime": f"{first}T00:00:00Z",
            "endDateTime": f"{last + timedelta(days=1)}T23:59:59Z",
        }
        marker = None
        if remote.is_default:
            changed = True
            if old and old.marker and _same_window(old, first, last):
                try:
                    items, marker = self._pages(access, old.marker, None)
                    changed = bool(items)
                except StartOver:
                    marker = None
            if not marker:
                _, marker = self._pages(access, f"{self.api}/me/calendarView/delta", window)
            if old and not changed:
                return Copy(old.first, old.last, marker, old.events)
        items, _ = self._pages(
            access,
            f"{self.api}/me/calendars/{quote(remote.id, safe='')}/calendarView",
            window | {"$select": ",".join(self.parts), "$top": "500"},
        )
        events = {}
        for item in items:
            if item.get("isCancelled"):
                continue
            kept = _keep(item, self.parts)
            place = (item.get("location") or {}).get("displayName")
            kept["location"] = {"displayName": place or ""}  # leave out address and coordinates
            events[item["id"]] = kept
        return Copy(first.isoformat(), last.isoformat(), marker, events)

    def watch(
        self, access: str, remote: Remote, old: Hook | None, address: str, secret: str, now: float
    ) -> Hook | None:
        if not remote.is_default:
            return None
        # The longest allowed is just under seven days.
        until = datetime.fromtimestamp(now, UTC) + timedelta(days=6)
        expires = until.strftime("%Y-%m-%dT%H:%M:%SZ")
        if old:  # a second one for the same thing would be refused
            url = f"{self.api}/subscriptions/{quote(old.id, safe='')}"
            try:
                self.call(access, "PATCH", url, json={"expirationDateTime": expires})
                return Hook(old.id, until.timestamp())
            except Refused:
                pass  # it is gone already
        reply = self.call(
            access,
            "POST",
            f"{self.api}/subscriptions",
            json={
                "changeType": "created,updated,deleted",
                "notificationUrl": address,
                "lifecycleNotificationUrl": address,
                "resource": "me/events",
                "expirationDateTime": expires,
                "clientState": secret,
            },
        )
        return Hook(reply["id"], until.timestamp())

    def unwatch(self, access: str, hook: Hook) -> None:
        self.call(access, "DELETE", f"{self.api}/subscriptions/{quote(hook.id, safe='')}")


KINDS: dict[str, type[Provider]] = {"google": Google, "microsoft": Microsoft}
