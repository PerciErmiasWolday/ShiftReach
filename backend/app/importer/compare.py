"""Compare a calendar with the plan and say what importing it would do. Changes nothing itself.

Each imported commitment remembers what the calendar said when it was accepted. With that, every
difference has an owner: if the calendar moved an event, the move is offered; if the user moved it,
their edit stays; if both did, the user chooses. Pay, role, place and status are never touched.
"""

import hashlib
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from app.importer.events import CalendarEvent, fits_in_a_day
from app.planner.calendar import ONE_DAY, expand
from app.planner.conflicts import find_overlaps
from app.planner.earnings import rate_on
from app.planner.models import Calendar, CalendarSource, Commitment, Plan, Rule

State = Literal[
    "new",
    "duplicate",  # looks like something already in the plan
    "needs_answer",  # no rule says what this is
    "changed",
    "both_changed",  # moved in the calendar and by the user, differently
    "unchanged",
    "removed",  # cancelled, or gone from a calendar we can see all of
    "missing",  # not in this file, which may only be part of the calendar
    "declined",
    "unsupported",
]
CLOSE = timedelta(minutes=15)


@dataclass
class Change:
    key: str
    state: State
    title: str
    location: str
    date: date
    start: time | None = None
    end: time | None = None
    existing_id: str | None = None
    # What to save if accepted. On an unchanged event: the same thing under the event's new id.
    commitment: Commitment | None = None
    # What to save if the user keeps their own, so that the same question does not come back.
    keep: Commitment | None = None
    notes: list[str] = field(default_factory=list)


def compare(
    plan: Plan, calendar: Calendar, events: list[CalendarEvent], first: date, last: date,
    *, complete: bool,
) -> list[Change]:  # fmt: skip
    """`complete` means an event that is not listed is really gone from the calendar."""
    imported = {
        f"{c.source.uid}|{c.source.instance}": c
        for c in plan.commitments
        if c.source and c.source.calendar_id == calendar.id
    }
    declined = set(calendar.declined)
    # Came from this calendar once and became the user's own: disconnected, or kept when cancelled.
    # A new import would get the same id and overwrite it.
    unlinked = {c.id: c for c in plan.commitments if c.source is None}
    own = {
        e.key: unlinked[i] for e in events
        if (i := _id_for(calendar, e)) in unlinked and e.key not in imported
    }  # fmt: skip
    _find_recreated(imported, events, declined | own.keys(), first, last, complete=complete)
    twins = _Twins(plan, calendar, first, last)
    changes: dict[str, Change] = {}
    for event in events:
        mine = imported.get(event.key)
        change = Change(
            key=event.key, state="new", title=event.title, location=event.location, date=event.day,
            start=_clock(event.start), end=_clock(event.end),
            existing_id=mine.id if mine else None,
        )  # fmt: skip
        if event.cancelled:
            if mine is None:
                changes.pop(event.key, None)
                continue
            change.state = "removed"
        elif not fits_in_a_day(event):
            change.state = "unsupported"
            change.notes.append(
                "All-day events have no start time."
                if event.start is None
                else "Only events of up to 24 hours can be added."
            )
        elif mine:
            _follow(change, event, mine)
        elif event.key in own:
            _link_again(change, event, own[event.key], calendar)
        elif event.key in declined:
            _classify(change, event, plan, calendar)
            change.state = "declined"
        else:
            _classify(change, event, plan, calendar)
            twin = twins.find(event) if change.state == "new" else None
            if twin:
                change.state = "duplicate"
                change.notes.append(f"You already have {twin} at this time.")
            twins.add(event)
        changes[event.key] = change

    for key, mine in imported.items():
        if key not in changes and first <= mine.date <= last and mine.source:
            changes[key] = Change(
                key=key, state="removed" if complete else "missing", title=mine.source.title,
                location=mine.source.location, date=mine.date, start=mine.start, end=mine.end,
                existing_id=mine.id,
            )  # fmt: skip
    found = sorted(changes.values(), key=lambda c: (c.date, c.start or time(0), c.key))
    _note_problems(plan, found, first, last)
    return found


def _find_recreated(
    imported: dict[str, Commitment], events: list[CalendarEvent], declined: set[str],
    first: date, last: date, *, complete: bool,
) -> None:  # fmt: skip
    """Some scheduling sites delete a shift and add it again under a new id instead of changing it.
    Recognise it, or the user's pay, role and notes would go with the old one."""
    listed = {e.key for e in events if not e.cancelled}
    cancelled = {e.key for e in events if e.cancelled}
    fresh = [
        e for e in events
        if not e.cancelled and e.key not in imported and e.key not in declined and fits_in_a_day(e)
    ]  # fmt: skip

    def adopt(old: str, event: CalendarEvent) -> None:
        imported[event.key] = imported.pop(old)
        fresh.remove(event)

    def lost() -> list[tuple[str, CalendarSource]]:
        return [
            (key, c.source) for key, c in imported.items()
            if c.source and key not in listed and first <= c.source.date <= last
        ]  # fmt: skip

    # The same title at the same time is the same event.
    for key, was in lost():
        for event in fresh:
            now = _snapshot(event, was.calendar_id)
            if (now.title, now.date, now.start, now.end) == (
                was.title, was.date, was.start, was.end,
            ):  # fmt: skip
                adopt(key, event)
                break
    # One gone and one new with the same title on the same day: it was moved. With more, who knows.
    gone: dict[tuple[str, date], list[str]] = defaultdict(list)
    arrived: dict[tuple[str, date], list[CalendarEvent]] = defaultdict(list)
    for key, was in lost():
        if complete or key in cancelled:
            gone[was.title, was.date].append(key)
    for event in fresh:
        arrived[event.title, event.day].append(event)
    for same, keys in gone.items():
        if len(keys) == len(arrived[same]) == 1:
            adopt(keys[0], arrived[same][0])


def _clock(moment: datetime | None) -> time | None:
    return moment.time().replace(tzinfo=None) if moment else None


def _snapshot(event: CalendarEvent, calendar_id: str) -> CalendarSource:
    assert event.start and event.end
    return CalendarSource(
        calendar_id=calendar_id, uid=event.uid, instance=event.instance, title=event.title,
        location=event.location, date=event.day, start=event.start.time(), end=event.end.time(),
    )  # fmt: skip


def _follow(change: Change, event: CalendarEvent, mine: Commitment) -> None:
    """The event is already in the plan. What has changed since, and on which side?"""
    was = mine.source
    assert was
    now = _snapshot(event, was.calendar_id)
    if now == was.model_copy(update={"uid": now.uid, "instance": now.instance}):
        change.state = "unchanged"
        if now != was:
            change.commitment = mine.model_copy(update={"source": now})
        return
    before, after = (was.date, was.start, was.end), (now.date, now.start, now.end)
    current = (mine.date, mine.start, mine.end)
    # A renamed event renames ours only while the user has not chosen a name themselves.
    title = now.title[:120] if mine.title == was.title[:120] else mine.title
    keep = mine.model_copy(update={"source": now, "title": title})
    change.commitment = keep.model_copy(
        update={"date": now.date, "start": now.start, "end": now.end}
    )
    change.state = "changed"
    change.keep = mine.model_copy(update={"source": now})
    if after == before:
        change.commitment = keep
    elif current not in (before, after):
        change.state, change.keep = "both_changed", keep
        change.notes.append(f"You changed it to {_when(current)}.")
    else:
        change.notes.append(f"Was {_when(before)}.")
    if now.title != was.title:
        change.notes.append(f"Was called {was.title}.")
    if now.location != was.location:
        change.notes.append(
            f"The calendar now says: {now.location}. Check the place."
            if now.location
            else "The calendar no longer gives a place."
        )


def _link_again(change: Change, event: CalendarEvent, mine: Commitment, calendar: Calendar) -> None:
    """Follow the event again with everything the user set. What the calendar said before is
    forgotten, so if the times differ nobody knows who moved it, and the user chooses."""
    now = _snapshot(event, calendar.id)
    change.existing_id = mine.id
    linked = mine.model_copy(update={"source": now})
    change.commitment = linked
    if (mine.date, mine.start, mine.end) == (now.date, now.start, now.end):
        change.state = "unchanged"
        return
    change.state, change.keep = "both_changed", linked
    change.commitment = linked.model_copy(
        update={"date": now.date, "start": now.start, "end": now.end}
    )
    change.notes.append(f"In ShiftRun it is {_when((mine.date, mine.start, mine.end))}.")


def _id_for(calendar: Calendar, event: CalendarEvent) -> str:
    """The same event always gets the same id, so importing twice cannot add it twice."""
    return hashlib.sha256(f"{calendar.id}|{event.key}".encode()).hexdigest()[:32]


def _when(times: tuple[date, time, time]) -> str:
    day, start, end = times
    return f"{day:%a %b} {day.day}, {_ampm(start)} to {_ampm(end)}"


def _ampm(clock: time) -> str:
    return f"{clock.hour % 12 or 12}:{clock:%M %p}"


def _fits(rule: Rule, title: str) -> bool:
    if rule.match == "all":
        return True
    wanted, title = rule.text.casefold(), title.casefold()
    return wanted == title if rule.match == "is" else bool(wanted) and wanted in title


def _classify(change: Change, event: CalendarEvent, plan: Plan, calendar: Calendar) -> None:
    rule = next((r for r in calendar.rules if _fits(r, event.title)), None)
    if rule is None:
        change.state = "needs_answer"
        return
    if rule.skip:
        change.state = "declined"
        return
    assert event.start and event.end
    shift = rule.kind == "shift"
    change.commitment = Commitment(
        id=_id_for(calendar, event),
        kind=rule.kind,
        title="" if shift else event.title[:120],
        date=event.day,
        start=event.start.time(),
        end=event.end.time(),
        location_id=rule.location_id,
        online=rule.online,
        protected=rule.protected,
        employer_id=rule.employer_id if shift else None,
        role_id=rule.role_id if shift else None,
        status=rule.status if shift else "confirmed",
        source=_snapshot(event, calendar.id),
    )
    if rule.location_id is None and not rule.online:
        change.notes.append("No place set, so travel is not checked.")


class _Twins:
    """Finds commitments at the same time as an event: probably the same thing, typed in before."""

    def __init__(self, plan: Plan, calendar: Calendar, first: date, last: date) -> None:
        self.tz = ZoneInfo(plan.settings.timezone)
        self.at: dict[date, list[tuple[datetime, datetime, str, bool]]] = defaultdict(list)
        for o in expand(plan, first - ONE_DAY, last + ONE_DAY):
            source = o.commitment.source
            if not (source and source.calendar_id == calendar.id):
                self.at[o.date].append((o.start, o.end, o.title, False))

    def find(self, event: CalendarEvent) -> str | None:
        assert event.start and event.end
        for start, end, title, same_calendar in self.at[event.day]:
            # Within one calendar, two different things at once are a clash, not a copy.
            if same_calendar and title != event.title:
                continue
            if abs(start - event.start) <= CLOSE and abs(end - event.end) <= CLOSE:
                return title
        return None

    def add(self, event: CalendarEvent) -> None:
        assert event.start and event.end
        self.at[event.day].append((event.start, event.end, event.title, True))


def _note_problems(plan: Plan, changes: list[Change], first: date, last: date) -> None:
    """Say which arriving events have no pay rate, or would overlap something."""
    arriving = {
        c.commitment.id: c
        for c in changes
        if c.commitment and c.state in ("new", "changed", "both_changed")
    }
    leaving = {c.existing_id for c in changes if c.state == "removed"}
    others = [c for c in plan.commitments if c.id not in arriving and c.id not in leaving]
    after = plan.model_copy(
        update={"commitments": others + [c.commitment for c in arriving.values()]}
    )
    occurrences = {o.key: o for o in expand(after, first - ONE_DAY, last + ONE_DAY)}
    for o in occurrences.values():
        change = arriving.get(o.commitment.id)
        if change and change.state == "new" and o.role and rate_on(o, o.date) is None:
            change.notes.append("No pay rate for this date.")
    for clash in find_overlaps(list(occurrences.values())):
        pair = [occurrences[k] for k in clash.keys]
        for one, other in (pair, pair[::-1]):
            change = arriving.get(one.commitment.id)
            if change:
                change.notes.append(f"Overlaps {other.title}.")
