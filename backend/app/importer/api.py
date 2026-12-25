"""POST /api/v1/calendar/preview. Stateless, like the planner: read, compare, answer, forget."""

from datetime import date, datetime, time, timedelta
from typing import Literal, Self
from zoneinfo import ZoneInfo

from fastapi import APIRouter
from pydantic import BaseModel, Field, model_validator

from app.importer.compare import State, compare
from app.importer.events import GoogleEvent, OutlookEvent, read_google, read_ics, read_outlook
from app.planner.models import Calendar, Commitment, Plan

router = APIRouter(prefix="/api/v1/calendar")

LONGEST = timedelta(days=370)
# Named so that a field called "date" does not hide the type.
Date = date


class PreviewIn(BaseModel):
    """`plan.calendars` holds the rules to apply, including any the user is still trying out."""

    plan: Plan
    first: date
    last: date
    # One of the three. A synced list must be everything the calendar has in these dates:
    # an accepted event that is not in it counts as removed.
    ics: str | None = Field(None, max_length=3_000_000)
    file_name: str = Field("Calendar", max_length=255)
    google: list[GoogleEvent] | None = Field(None, max_length=5000)
    google_calendar_id: str = Field("", max_length=290)
    outlook: list[OutlookEvent] | None = Field(None, max_length=5000)
    outlook_calendar_id: str = Field("", max_length=290)

    @model_validator(mode="after")
    def check(self) -> Self:
        if sum(given is not None for given in (self.ics, self.google, self.outlook)) != 1:
            raise ValueError("send a file, Google events or Outlook events")
        if not timedelta(0) <= self.last - self.first <= LONGEST:
            raise ValueError("the dates must cover a year at most")
        return self


class ChangeOut(BaseModel):
    key: str
    state: State
    title: str
    location: str
    date: Date
    start: time | None
    end: time | None
    existing_id: str | None
    commitment: Commitment | None
    keep: Commitment | None
    notes: list[str]


class PreviewOut(BaseModel):
    calendar_id: str
    calendar_name: str
    source: Literal["file", "google", "outlook"]
    changes: list[ChangeOut]
    unreadable: int
    read_at: datetime


@router.post("/preview")
def preview(body: PreviewIn) -> PreviewOut:
    tz = ZoneInfo(body.plan.settings.timezone)
    if body.ics is not None:
        reading = read_ics(body.ics, body.first, body.last, tz)
        name = reading.name or body.file_name.removesuffix(".ics") or "Calendar"
        # A file has no identity of its own, so exports with the same name count as one calendar.
        known = Calendar(id=f"file:{name}"[:300], name=name)
        source: Literal["file", "google", "outlook"] = "file"
    elif body.outlook is not None:
        source = "outlook"
        reading = read_outlook(body.outlook, body.first, body.last, tz)
        known = Calendar(id=f"outlook:{body.outlook_calendar_id}", name="Outlook")
    else:
        source = "google"
        reading = read_google(body.google or [], body.first, body.last, tz)
        known = Calendar(id=f"google:{body.google_calendar_id}", name="Google Calendar")
    calendar = next((c for c in body.plan.calendars if c.id == known.id), known)
    changes = compare(
        body.plan, calendar, reading.events, body.first, body.last, complete=source != "file"
    )
    return PreviewOut(
        calendar_id=calendar.id,
        calendar_name=calendar.name,
        source=source,
        changes=[ChangeOut.model_validate(c, from_attributes=True) for c in changes],
        unreadable=reading.unreadable,
        read_at=datetime.now(tz),
    )
