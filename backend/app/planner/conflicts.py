"""Can one person actually attend all of this?

Two questions, asked of occurrences sorted by start time:
  1. Do any two overlap?
  2. When they do not, is the gap long enough to close up, travel and get ready?
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal

from app.planner.calendar import Occurrence
from app.planner.models import Plan

# After a gap this long we assume the user went home, so the next journey starts there.
GOES_HOME_AFTER = timedelta(hours=8)

ConflictType = Literal[
    "OVERLAP", "PROTECTED_OVERLAP", "INSUFFICIENT_TRAVEL_TIME", "LIMITED_BUFFER", "UNKNOWN_TRAVEL"
]
Severity = Literal["blocking", "warning", "unknown"]


@dataclass(frozen=True)
class Travel:
    minutes: int
    source: Literal["same_place", "your_estimate"]


# Milestone 2 adds a second implementation of this, backed by the transit schedule.
TravelFinder = Callable[[str, str], Travel | None]


@dataclass(frozen=True)
class Journey:
    from_key: str | None  # None: from home
    to_key: str | None  # None: to home
    from_location: str
    to_location: str
    travel: Travel | None
    leave_by: datetime | None
    arrive: datetime | None  # only for journeys home


@dataclass(frozen=True)
class Conflict:
    type: ConflictType
    severity: Severity
    keys: tuple[str, str]
    summary: str
    available_minutes: int
    required_minutes: int | None
    closing_minutes: int = 0
    travel_minutes: int | None = None
    preparation_minutes: int = 0
    from_location: str | None = None
    to_location: str | None = None
    suggestions: list[str] = field(default_factory=list)

    @property
    def id(self) -> str:
        return f"{self.type}:{self.keys[0]}:{self.keys[1]}"

    @property
    def deficit_minutes(self) -> int:
        return max(0, (self.required_minutes or 0) - self.available_minutes)


def cannot_attend(items: list[Occurrence], conflicts: list[Conflict]) -> set[str]:
    """Keys of items whose place in the schedule is in doubt.

    Two confirmed items that clash put each other in doubt. An optional shift only puts itself
    in doubt: turning it down solves the problem.
    """
    firm = {o.key for o in items if o.firm}
    doubtful: set[str] = set()
    for c in conflicts:
        if c.severity == "blocking":
            keys = set(c.keys)
            doubtful |= keys if keys <= firm else keys - firm
    return doubtful


def user_estimates(plan: Plan) -> TravelFinder:
    known = {(t.from_id, t.to_id): t.minutes for t in plan.travel_times}

    def find(origin: str, destination: str) -> Travel | None:
        if origin == destination:
            return Travel(0, "same_place")
        minutes = known.get((origin, destination), known.get((destination, origin)))
        return None if minutes is None else Travel(minutes, "your_estimate")

    return find


def _minutes(span: timedelta) -> int:
    return int(span.total_seconds() // 60)


def find_overlaps(items: list[Occurrence]) -> list[Conflict]:
    """`items` must be sorted by start.

    Because they are, once one item starts at or after this one ends, every later item does too,
    and the inner loop can stop. Comparing every pair would be O(n²); this is O(n log n) for the
    sort plus the number of overlaps found.
    """
    found = []
    for i, a in enumerate(items):
        for b in items[i + 1 :]:
            if b.start >= a.end:
                break
            shared = _minutes(min(a.end, b.end) - b.start)
            # An optional shift against something protected: the shift is what has to give.
            guarded = (a.commitment.protected and not b.firm) or (
                b.commitment.protected and not a.firm
            )
            optional = next((o for o in (a, b) if not o.firm), None)
            found.append(
                Conflict(
                    type="PROTECTED_OVERLAP" if guarded else "OVERLAP",
                    severity="blocking",
                    keys=(a.key, b.key),
                    summary=f"{a.title} and {b.title} overlap by {spell(shared)}.",
                    available_minutes=0,
                    required_minutes=shared,
                    suggestions=[f"Turn down the optional {optional.title} shift."]
                    if optional
                    else [f"Move or shorten {a.title} or {b.title}, or give one of them up."],
                )
            )
    return found


def spell(minutes: int) -> str:
    hours, rest = divmod(minutes, 60)
    return " ".join([f"{hours} hr"] * (hours > 0) + [f"{rest} min"] * (rest > 0 or hours == 0))


def longest_gap(start: datetime, end: datetime, busy: list[Occurrence]) -> timedelta:
    """The longest free stretch between two instants. Used when an online class sits between two
    places: the trip has to fit in one side of it. Negative when `end` comes first."""
    if end <= start:
        return end - start
    best = timedelta(0)
    for b in busy:
        best = max(best, b.start - start)
        start = max(start, b.end)
    return max(best, end - start)


def check_travel(
    items: list[Occurrence], plan: Plan, travel: TravelFinder
) -> tuple[list[Conflict], list[Journey]]:
    """Check each pair of consecutive in-person commitments, plus the trips from and to home.

    An optional shift never hides the trip between the two confirmed commitments around it: the
    user may well turn it down. So all three pairs are checked.
    """
    conflicts: list[Conflict] = []
    journeys: list[Journey] = []
    names = {p.id: p.name for p in plan.locations}
    home = plan.settings.home_location_id
    online = [o for o in items if o.commitment.online]
    # A commitment with no place gives nothing to measure from, so it is left out.
    placed = [o for o in items if not o.commitment.online and o.commitment.location_id]
    has_previous: set[str] = set()

    for i, a in enumerate(placed):
        a_place = a.commitment.location_id or ""
        has_next = False
        for b in placed[i + 1 :]:
            if b.start - a.end > GOES_HOME_AFTER:
                break
            if b.start < a.end:
                continue  # reported as an overlap
            b_place = b.commitment.location_id or ""
            has_next = has_next or b.firm or not a.firm
            if a.firm or not b.firm:
                has_previous.add(b.key)
            trip = travel(a_place, b_place)
            closing, preparation = _minutes(a.free_from - a.end), _minutes(b.start - b.ready_by)
            between = [o for o in online if o.end > a.free_from and o.start < b.ready_by]
            window = longest_gap(a.free_from, b.ready_by, between)
            journeys.append(
                Journey(
                    a.key, b.key, a_place, b_place, trip,
                    None if trip is None else b.ready_by - timedelta(minutes=trip.minutes), None,
                )
            )  # fmt: skip
            conflicts += _judge(
                a, b, trip, closing, preparation, _minutes(window) + closing + preparation,
                names, plan.settings.buffer_minutes,
            )  # fmt: skip
            if b.firm:
                break

        if home and not has_next:
            trip = travel(a_place, home)
            arrive = None if trip is None else a.free_from + timedelta(minutes=trip.minutes)
            journeys.append(Journey(a.key, None, a_place, home, trip, a.free_from, arrive))

    if home:
        for b in placed:
            if b.key not in has_previous:
                b_place = b.commitment.location_id or ""
                trip = travel(home, b_place)
                leave = None if trip is None else b.ready_by - timedelta(minutes=trip.minutes)
                journeys.append(Journey(None, b.key, home, b_place, trip, leave, None))
    return conflicts, journeys


def _judge(
    a: Occurrence,
    b: Occurrence,
    trip: Travel | None,
    closing: int,
    preparation: int,
    available: int,
    names: dict[str, str],
    buffer: int,
) -> list[Conflict]:
    a_place, b_place = a.commitment.location_id or "", b.commitment.location_id or ""

    def conflict(
        type_: ConflictType, severity: Severity, summary: str, suggestions: list[str]
    ) -> list[Conflict]:
        return [
            Conflict(
                type=type_,
                severity=severity,
                keys=(a.key, b.key),
                summary=summary,
                available_minutes=available,
                required_minutes=None if trip is None else closing + trip.minutes + preparation,
                closing_minutes=closing,
                travel_minutes=trip.minutes if trip else None,
                preparation_minutes=preparation,
                from_location=a_place,
                to_location=b_place,
                suggestions=suggestions,
            )
        ]

    if trip is None:
        return conflict(
            "UNKNOWN_TRAVEL",
            "unknown",
            f"How long does {names[a_place]} to {names[b_place]} take? Without it, "
            f"{a.title} to {b.title} is not checked.",
            [],
        )
    spare = available - (closing + trip.minutes + preparation)
    if spare < 0:
        short = spell(-spare)
        optional = next((o for o in (b, a) if not o.firm), None)
        return conflict(
            "INSUFFICIENT_TRAVEL_TIME",
            "blocking",
            f"Not enough time to get from {a.title} to {b.title}: {short} short.",
            [f"Turn down the optional {optional.title} shift."]
            if optional
            else [f"Leave {a.title} {short} earlier.", f"Start {b.title} {short} later."],
        )
    # Staying in one building, a short gap is just a short gap.
    if spare < buffer and trip.source != "same_place":
        return conflict(
            "LIMITED_BUFFER",
            "warning",
            f"{a.title} to {b.title} is tight: {spell(spare)} to spare. "
            f"You asked for at least {spell(buffer)}.",
            [f"Leave {a.title} on time, or find a faster way there."],
        )
    return []
