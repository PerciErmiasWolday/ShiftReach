"""Turn commitments, including repeating ones, into dated occurrences.

Clock times are kept as the user typed them and only become UTC instants here, one date at a
time. That is why a class at 9:00 stays at 9:00 when the clocks change, and why a night shift
that spans the change is an hour shorter or longer than its clock times suggest.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.limits import check_size, check_time
from app.planner.models import Commitment, Employer, Plan, Role

ONE_DAY = timedelta(days=1)


@dataclass(frozen=True)
class Occurrence:
    commitment: Commitment
    date: date  # the local date it starts on
    start: datetime  # UTC
    end: datetime  # UTC
    employer: Employer | None
    role: Role | None

    @property
    def key(self) -> str:
        return f"{self.commitment.id}:{self.date.isoformat()}"

    @property
    def is_shift(self) -> bool:
        return self.commitment.kind == "shift"

    @property
    def role_id(self) -> str:
        return self.commitment.role_id or ""

    @property
    def title(self) -> str:
        if self.commitment.title:
            return self.commitment.title
        return self.employer.name if self.employer else self.commitment.kind.capitalize()

    @property
    def firm(self) -> bool:
        """Something the user has committed to, as opposed to a shift they are considering."""
        return self.commitment.kind != "shift" or self.commitment.status == "confirmed"

    def _setting(self, name: str) -> int:
        own = getattr(self.commitment, name)
        if own is not None:
            return int(own)
        return int(getattr(self.role, name)) if self.role else 0

    @property
    def break_minutes(self) -> int:
        return self._setting("break_minutes")

    @property
    def ready_by(self) -> datetime:
        """When the user must be there, to have time to prepare."""
        return self.start - timedelta(minutes=self._setting("preparation_minutes"))

    @property
    def free_from(self) -> datetime:
        """When the user can actually leave, after closing up."""
        return self.end + timedelta(minutes=self._setting("closing_minutes"))


def to_utc(day: date, clock: time, tz: ZoneInfo) -> datetime:
    return datetime.combine(day, clock.replace(tzinfo=None), tzinfo=tz).astimezone(UTC)


def instants(day: date, start: time, end: time, tz: ZoneInfo) -> tuple[datetime, datetime]:
    """When something with these clock times really begins and ends. An end at or before the start
    is on the next day."""
    begins = to_utc(day, start, tz)
    ends = to_utc(day if end > start else day + ONE_DAY, end, tz)
    if ends <= begins:
        # 2:30 to 3:00 on the night the clocks jump from 2:00 to 3:00. The start moves past the
        # end, so keep the length that was typed instead of losing the item.
        ends = begins + (datetime.combine(day, end) - datetime.combine(day, start))
    return begins, ends


def happens_on(c: Commitment, day: date) -> bool:
    if day in c.skip_dates:
        return False
    if c.repeat is None:
        return day == c.date
    return (
        day >= c.date
        and (c.repeat.until is None or day <= c.repeat.until)
        and day.weekday() in c.repeat.weekdays
    )


def expand(plan: Plan, first: date, last: date) -> list[Occurrence]:
    """Every occurrence starting from `first` to `last` inclusive, in time order."""
    tz = ZoneInfo(plan.settings.timezone)
    employers = {e.id: e for e in plan.employers}
    roles = {(e.id, r.id): r for e in plan.employers for r in e.roles}
    found = []
    for c in plan.commitments:
        check_time()
        is_shift = c.kind == "shift"
        day = first
        while day <= last:
            if happens_on(c, day):
                start, end = instants(day, c.start, c.end, tz)
                found.append(
                    Occurrence(
                        commitment=c,
                        date=day,
                        start=start,
                        end=end,
                        employer=employers.get(c.employer_id or "") if is_shift else None,
                        role=roles.get((c.employer_id or "", c.role_id or ""))
                        if is_shift
                        else None,
                    )
                )
            day += ONE_DAY
        check_size(found)
    found.sort(key=lambda o: (o.start, o.end, o.key))
    return found


@dataclass(frozen=True)
class DayPart:
    """The part of an occurrence that falls on one local date."""

    date: date
    start: datetime  # UTC
    end: datetime  # UTC

    @property
    def minutes(self) -> int:
        return int((self.end - self.start).total_seconds() // 60)


def split_by_day(start: datetime, end: datetime, tz: ZoneInfo) -> list[DayPart]:
    """Cut a stretch of time at each local midnight. The parts always add up to the whole."""
    parts = []
    while start < end:
        day = start.astimezone(tz).date()
        cut = min(end, to_utc(day + ONE_DAY, time(0), tz))
        parts.append(DayPart(day, start, cut))
        start = cut
    return parts
