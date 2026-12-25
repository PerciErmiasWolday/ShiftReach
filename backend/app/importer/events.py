"""Read calendar events, from an .ics file or Google's API, into one simple shape.

Recurring series are unrolled into single dated events. Only titles, places and times are kept:
descriptions and guest lists are never read.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import recurring_ical_events
from icalendar import Calendar, Component, Event
from pydantic import BaseModel, Field

from app.errors import AppError
from app.limits import check_time

MOST_EVENTS = 1500
# Rules that repeat within a day are not schedules, and could unroll into millions of events.
TOO_OFTEN = {"SECONDLY", "MINUTELY", "HOURLY"}
MOST_PER_DAY = 24


@dataclass(frozen=True)
class CalendarEvent:
    uid: str
    instance: str  # which repeat of a series, by its original start; "" for a single event
    title: str
    location: str
    start: datetime | None  # local to the user; None for all-day events
    end: datetime | None
    day: date
    cancelled: bool = False

    @property
    def key(self) -> str:
        return f"{self.uid}|{self.instance}"


@dataclass(frozen=True)
class Reading:
    name: str | None
    events: list[CalendarEvent]
    unreadable: int  # events that were broken and had to be left out


def read_ics(text: str, first: date, last: date, tz: ZoneInfo) -> Reading:
    try:
        calendar = Calendar.from_ical(text)
    except (ValueError, IndexError, KeyError) as error:
        raise AppError(
            "INVALID_CALENDAR", "That file is not a calendar ShiftRun can read.", 422
        ) from error
    if not isinstance(calendar, Calendar):
        raise AppError("INVALID_CALENDAR", "That file is not a calendar ShiftRun can read.", 422)

    components = calendar.walk("VEVENT")
    series = set()
    broken = 0
    for component in components:
        if component.errors:
            broken += 1
        if any(name in component for name in ("RRULE", "RDATE", "RECURRENCE-ID")):
            series.add(str(component.get("UID", "")))
        _refuse_floods(component)

    name = calendar.get("X-WR-CALNAME")
    found = []
    try:
        query = recurring_ical_events.of(calendar, skip_bad_series=True)
        # Lazy, so that an endless calendar stops at the limit instead of filling memory.
        for event in query.after(datetime.combine(first, time(0), tz)):
            check_time()
            if not isinstance(event, Event):
                continue
            started = event.start
            day = started.astimezone(tz).date() if isinstance(started, datetime) else started
            if day > last:
                break
            if day >= first:
                found.append(_from_component(event, series, tz))
            _check_size(found)
    except (ValueError, TypeError, OverflowError) as error:
        raise AppError(
            "INVALID_CALENDAR", "This calendar has events ShiftRun cannot read.", 422
        ) from error
    return Reading(str(name)[:300] if name else None, found, broken)


def _refuse_floods(component: Component) -> None:
    rules = component.get("RRULE", [])
    for rule in rules if isinstance(rules, list) else [rules]:
        often = {str(f).upper() for f in rule.get("FREQ", [])} & TOO_OFTEN
        per_day = 1
        for part in ("BYHOUR", "BYMINUTE", "BYSECOND"):
            per_day *= max(1, len(rule.get(part, [])))
        if often or per_day > MOST_PER_DAY:
            raise AppError(
                "INVALID_CALENDAR",
                "This calendar has an event that repeats too often.",
                422,
            )


def _check_size(found: list[CalendarEvent]) -> None:
    if len(found) > MOST_EVENTS:
        raise AppError(
            "CALENDAR_TOO_LARGE",
            f"This calendar has more than {MOST_EVENTS} events in these dates. "
            "Export a smaller calendar, or only your work calendar.",
            422,
        )


def _from_component(event: Event, series: set[str], tz: ZoneInfo) -> CalendarEvent:
    uid = str(event.get("UID", ""))
    original = event.get("RECURRENCE-ID")
    return _event(
        uid=uid[:1100],
        instance=_instance(original.dt) if original and uid in series else "",
        title=str(event.get("SUMMARY", "")),
        location=str(event.get("LOCATION", "")),
        start=event.start,
        end=event.end,
        cancelled=str(event.get("STATUS", "")).upper() == "CANCELLED",
        tz=tz,
    )


def _instance(original: date) -> str:
    """The same text for the same moment, whichever time zone the calendar wrote it in."""
    if isinstance(original, datetime) and original.tzinfo:
        return original.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    return original.isoformat()


def _event(
    *, uid: str, instance: str, title: str, location: str, start: date, end: date,
    cancelled: bool, tz: ZoneInfo,
) -> CalendarEvent:  # fmt: skip
    def local(moment: date) -> datetime | None:
        if not isinstance(moment, datetime):
            return None
        # A time without a zone means "local time", so take it as the user's.
        placed = moment.astimezone(tz) if moment.tzinfo else moment.replace(tzinfo=tz)
        return placed.replace(second=0, microsecond=0)

    begins = local(start)
    return CalendarEvent(
        uid=uid,
        instance=instance,
        title=" ".join(title.split())[:300] or "Untitled",
        location=" ".join(location.split())[:300],
        start=begins,
        end=local(end),
        day=begins.date() if begins else start,
        cancelled=cancelled,
    )


# ---- Google Calendar


# Named so that a field called "date" does not hide the type.
Date = date


class GoogleTime(BaseModel):
    date: str | None = Field(None, max_length=10)
    dateTime: datetime | None = None

    def moment(self) -> Date | None:
        return self.dateTime or (datetime.fromisoformat(self.date).date() if self.date else None)


class GoogleEvent(BaseModel):
    """The parts of a Calendar API event we use. Deleted events may carry nothing but an id."""

    id: str = Field(max_length=1100)
    status: str = Field("confirmed", max_length=20)
    summary: str = Field("", max_length=5000)
    location: str = Field("", max_length=5000)
    recurringEventId: str | None = Field(None, max_length=1100)
    originalStartTime: GoogleTime | None = None
    start: GoogleTime | None = None
    end: GoogleTime | None = None


def read_google(items: Iterable[GoogleEvent], first: date, last: date, tz: ZoneInfo) -> Reading:
    """Events listed with singleEvents=true, so Google has already unrolled every series."""
    found = []
    unreadable = 0
    for item in items:
        original = item.originalStartTime.moment() if item.originalStartTime else None
        repeats = item.recurringEventId is not None and original is not None
        cancelled = item.status == "cancelled"
        start = item.start.moment() if item.start else None
        end = item.end.moment() if item.end else None
        if start is None or end is None:
            if not cancelled:
                unreadable += 1
                continue
            start = end = original or first
        event = _event(
            uid=(item.recurringEventId if repeats else None) or item.id,
            instance=_instance(original) if repeats and original else "",
            title=item.summary,
            location=item.location,
            start=start,
            end=end,
            cancelled=cancelled,
            tz=tz,
        )
        if cancelled or first <= event.day <= last:
            found.append(event)
            _check_size(found)
    return Reading(None, found, unreadable)


# ---- Outlook


class OutlookTime(BaseModel):
    dateTime: datetime
    timeZone: str = Field("UTC", max_length=80)

    def moment(self) -> datetime | None:
        if self.dateTime.tzinfo:
            return self.dateTime
        try:
            # We always ask for UTC. Another name is honoured if it is one we know.
            return self.dateTime.replace(tzinfo=ZoneInfo(self.timeZone))
        except (ZoneInfoNotFoundError, ValueError):
            return None


class OutlookLocation(BaseModel):
    displayName: str | None = Field(None, max_length=5000)


class OutlookEvent(BaseModel):
    """The parts of a Microsoft Graph event we use."""

    id: str = Field(max_length=1100)
    subject: str | None = Field(None, max_length=5000)
    location: OutlookLocation | None = None
    start: OutlookTime | None = None
    end: OutlookTime | None = None
    isAllDay: bool = False
    isCancelled: bool = False
    seriesMasterId: str | None = Field(None, max_length=1100)
    originalStart: datetime | None = None


def read_outlook(items: Iterable[OutlookEvent], first: date, last: date, tz: ZoneInfo) -> Reading:
    """Events listed with calendarView, so Microsoft has already unrolled every series."""
    found = []
    unreadable = 0
    for item in items:
        start: date | None = item.start.moment() if item.start else None
        end: date | None = item.end.moment() if item.end else None
        if start is None or end is None or item.start is None or item.end is None:
            unreadable += 1
            continue
        if item.isAllDay:  # midnight in no particular zone: only the date means something
            start, end = item.start.dateTime.date(), item.end.dateTime.date()
        original = item.originalStart
        if original and not original.tzinfo:
            original = original.replace(tzinfo=UTC)
        repeats = item.seriesMasterId is not None and original is not None
        event = _event(
            uid=(item.seriesMasterId if repeats else None) or item.id,
            instance=_instance(original) if repeats and original else "",
            title=item.subject or "",
            location=(item.location.displayName if item.location else None) or "",
            start=start,
            end=end,
            cancelled=item.isCancelled,
            tz=tz,
        )
        if first <= event.day <= last:
            found.append(event)
            _check_size(found)
    return Reading(None, found, unreadable)


def fits_in_a_day(event: CalendarEvent) -> bool:
    """A commitment starts on one date and ends within 24 hours."""
    return (
        event.start is not None
        and event.end is not None
        and timedelta(0) < event.end - event.start < timedelta(days=1)
        and event.start.time() != event.end.time()
    )
