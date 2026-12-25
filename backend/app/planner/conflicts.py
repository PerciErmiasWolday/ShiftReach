"""Can one person actually attend all of this?

Two questions, asked of occurrences sorted by start time:
  1. Do any two overlap?
  2. When they do not, is the gap long enough to close up, travel and get ready?
"""

from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from itertools import pairwise
from typing import Literal

from app.limits import check_size
from app.planner.calendar import Occurrence
from app.planner.models import Plan, Way
from app.planner.travel import NoTrip, TravelFinder, Trip

# After a gap this long we assume the user went home, so the next journey starts there.
GOES_HOME_AFTER = timedelta(hours=8)
# Standing at a stop for longer than this on the way home is not a real way home.
LONGEST_WAIT = timedelta(minutes=60)

VEHICLES: dict[Way, str] = {"car": "drive", "bike": "cycle"}

ConflictType = Literal[
    "OVERLAP",
    "PROTECTED_OVERLAP",
    "INSUFFICIENT_TRAVEL_TIME",
    "LIMITED_BUFFER",
    "UNKNOWN_TRAVEL",
    "NO_TRANSPORTATION",
    "SHORT_REST",
    "VEHICLE_ELSEWHERE",
]
Severity = Literal["blocking", "warning", "unknown"]


@dataclass(frozen=True)
class Journey:
    from_key: str | None  # None: from home
    to_key: str | None  # None: to home
    from_location: str
    to_location: str
    trip: Trip | None


@dataclass(frozen=True)
class Conflict:
    type: ConflictType
    severity: Severity
    keys: tuple[str, ...]  # two commitments, or one when the problem is getting home
    summary: str
    available_minutes: int
    required_minutes: int | None
    closing_minutes: int = 0
    travel_minutes: int | None = None
    preparation_minutes: int = 0
    from_location: str | None = None
    to_location: str | None = None
    # With a trip from the schedule: when to leave for it, and when the user is actually free.
    leave_by: datetime | None = None
    free_from: datetime | None = None
    source: str | None = None
    suggestions: list[str] = field(default_factory=list)

    @property
    def id(self) -> str:
        return ":".join([self.type, *self.keys])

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
            if len(keys) == 1:
                doubtful |= keys - firm  # hard to get home from, but the work is still paid
                continue
            doubtful |= keys if keys <= firm else keys - firm
    return doubtful


def only_rivals(items: list[Occurrence], conflicts: list[Conflict]) -> set[str]:
    """Optional shifts that clash with other optional shifts and nothing else. Not all of them can
    be worked, but one could be."""
    optional = {o.key for o in items if not o.firm}
    blocking = [set(c.keys) for c in conflicts if c.severity == "blocking"]
    rivals = {k for keys in blocking if len(keys) > 1 and keys <= optional for k in keys}
    return rivals - {k for keys in blocking if len(keys) == 1 or keys - optional for k in keys}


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
            check_size(found)
    return found


def spell(minutes: int) -> str:
    hours, rest = divmod(minutes, 60)
    return " ".join([f"{hours} hr"] * (hours > 0) + [f"{rest} min"] * (rest > 0 or hours == 0))


def free_gaps(
    start: datetime, end: datetime, busy: list[Occurrence]
) -> list[tuple[datetime, datetime]]:
    """The free stretches between two instants. Used when an online class sits between two places:
    the trip has to fit on one side of it. When `end` comes first, that one impossible gap."""
    gaps = []
    for b in busy:
        if b.start > start:
            gaps.append((start, b.start))
        start = max(start, b.end)
    if end > start or not gaps:
        gaps.append((start, end))
    return gaps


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
            between = [o for o in online if o.end > a.free_from and o.start < b.ready_by]
            conflict, trip = connect(a, b, between, travel, names, plan.settings.buffer_minutes)
            journeys.append(Journey(a.key, b.key, a_place, b_place, trip))
            check_size(journeys)
            conflicts += conflict
            if b.firm:
                break

        if home and not has_next:
            way_home = travel.depart_after(a_place, home, a.free_from)
            trip = way_home if isinstance(way_home, Trip) else None
            journeys.append(Journey(a.key, None, a_place, home, trip))
            wait = trip.leave - a.free_from if trip else timedelta(0)
            if way_home is NoTrip.NO_SERVICE or wait > LONGEST_WAIT:
                conflicts.append(
                    Conflict(
                        type="NO_TRANSPORTATION",
                        severity="blocking",
                        keys=(a.key,),
                        summary=f"After {a.title}, the next way home means waiting "
                        f"{spell(_minutes(wait))}."
                        if trip
                        else f"No bus or train takes you home after {a.title}.",
                        available_minutes=0,
                        required_minutes=None,
                        from_location=a_place,
                        to_location=home,
                        source="schedule",
                        suggestions=[f"Leave {a.title} earlier, or arrange another way home."],
                    )
                )

    if home:
        for b in placed:
            if b.key not in has_previous:
                b_place = b.commitment.location_id or ""
                outward = travel.arrive_by(home, b_place, b.ready_by)
                trip = outward if isinstance(outward, Trip) else None
                journeys.append(Journey(None, b.key, home, b_place, trip))
                if outward is NoTrip.NO_SERVICE:
                    conflicts.append(
                        Conflict(
                            type="NO_TRANSPORTATION",
                            severity="blocking",
                            keys=(b.key,),
                            summary=f"No bus or train gets you to {b.title} on time.",
                            available_minutes=0,
                            required_minutes=None,
                            from_location=home,
                            to_location=b_place,
                            source="schedule",
                            suggestions=[f"Start {b.title} later, or arrange another way there."],
                        )
                    )
    if plan.settings.step_free:  # there may be other buses and trains, so do not deny them
        conflicts = [
            replace(c, summary=c.summary.replace("No bus or train", "No step-free bus or train"))
            for c in conflicts
        ]
    return conflicts, journeys


def move_vehicle(parked: str | None, way: Way, journey: Journey) -> tuple[str | None, bool]:
    """Where the car or bike is after a trip, and whether the trip needed it while it was elsewhere.
    `parked` is None when nobody knows."""
    trip = journey.trip
    if trip is None or journey.from_location == journey.to_location:
        return parked, False
    if trip.way == way:
        return journey.to_location, parked not in (None, journey.from_location)
    if trip.source == "your_estimate" and trip.way is None and parked == journey.from_location:
        return None, False  # they may have taken it, so say nothing until its place is certain
    return parked, False


def check_vehicles(journeys: list[Journey], plan: Plan) -> list[Conflict]:
    """A car or bike has to be where the trip starts. Follow each one through the week.

    `journeys` are the trips that will really be made: confirmed commitments only.
    """
    names = {p.id: p.name for p in plan.locations}
    trips = sorted(
        ((j, j.trip.leave) for j in journeys if j.trip and j.from_location != j.to_location),
        key=lambda pair: pair[1],
    )
    found = []
    for way, verb in VEHICLES.items():
        parked = plan.settings.home_location_id  # None: not known
        for j, _ in trips:
            before = parked
            parked, elsewhere = move_vehicle(parked, way, j)
            if elsewhere:
                found.append(
                    Conflict(
                        type="VEHICLE_ELSEWHERE",
                        severity="warning",
                        keys=tuple(k for k in (j.from_key, j.to_key) if k),
                        summary=f"You {verb} from {names[j.from_location]} to "
                        f"{names[j.to_location]}, but your {way} is at {names[before or '']}.",
                        available_minutes=0,
                        required_minutes=None,
                        from_location=j.from_location,
                        to_location=j.to_location,
                        suggestions=[
                            f"Take the {way} on the trips before, or go another way this time."
                        ],
                    )
                )
    return found


def check_rest(items: list[Occurrence], minimum: int | None) -> list[Conflict]:
    """Shifts on different days with less time between them than the user wants to rest."""
    found = []
    shifts = [o for o in items if o.is_shift]
    for a, b in pairwise(shifts):
        rest = _minutes(b.start - a.free_from)
        if minimum and a.date != b.date and 0 <= rest < minimum:
            found.append(
                Conflict(
                    type="SHORT_REST",
                    severity="warning",
                    keys=(a.key, b.key),
                    summary=f"Only {spell(rest)} of rest between {a.title} and {b.title}. "
                    f"You asked for {spell(minimum)}.",
                    available_minutes=rest,
                    required_minutes=minimum,
                    suggestions=[f"Finish {a.title} earlier, or start {b.title} later."],
                )
            )
    return found


def connect(
    a: Occurrence,
    b: Occurrence,
    between: list[Occurrence],
    travel: TravelFinder,
    names: dict[str, str],
    buffer: int,
) -> tuple[list[Conflict], Trip | None]:
    """The trip from one commitment to the next, and what is wrong with it, if anything.

    Ask one question of each free gap: what is the latest you could leave and still be on time?
    Compare that with when you are free. The difference is exactly how much time you have to spare,
    or how much earlier you would need to get away.
    """
    a_place, b_place = a.commitment.location_id or "", b.commitment.location_id or ""
    closing, preparation = _minutes(a.free_from - a.end), _minutes(b.start - b.ready_by)
    options: list[tuple[int, datetime, datetime, Trip]] = []
    reason = NoTrip.UNKNOWN
    for start, end in free_gaps(a.free_from, b.ready_by, between):
        answer = travel.arrive_by(a_place, b_place, end)
        if isinstance(answer, Trip):
            options.append((_minutes(answer.leave - start), start, end, answer))
        else:
            reason = answer
    optional = next((o for o in (b, a) if not o.firm), None)
    turn_down = [f"Turn down the optional {optional.title} shift."] if optional else []

    if not options:
        no_service = reason is NoTrip.NO_SERVICE
        if no_service:
            summary = f"No bus or train gets you from {a.title} to {b.title} in time."
        elif reason is NoTrip.OUTSIDE_DATES:
            summary = (
                f"The transit schedule does not cover this date. How long does {names[a_place]} "
                f"to {names[b_place]} take?"
            )
        else:
            summary = (
                f"How long does {names[a_place]} to {names[b_place]} take? Without it, "
                f"{a.title} to {b.title} is not checked."
            )
        return [
            Conflict(
                type="NO_TRANSPORTATION" if no_service else "UNKNOWN_TRAVEL",
                severity="blocking" if no_service else "unknown",
                keys=(a.key, b.key),
                summary=summary,
                available_minutes=_minutes(b.start - a.end),
                required_minutes=None,
                closing_minutes=closing,
                preparation_minutes=preparation,
                from_location=a_place,
                to_location=b_place,
                source="schedule" if no_service else None,
                suggestions=turn_down
                or (["Change one of them, or arrange another way there."] if no_service else []),
            )
        ], None

    spare, start, end, trip = max(options, key=lambda option: option[0])
    available = _minutes(end - start) + closing + preparation

    def conflict(
        type_: ConflictType, severity: Severity, summary: str, suggestions: list[str]
    ) -> Conflict:
        return Conflict(
            type=type_,
            severity=severity,
            keys=(a.key, b.key),
            summary=summary,
            available_minutes=available,
            required_minutes=available - spare,
            closing_minutes=closing,
            travel_minutes=trip.minutes,
            preparation_minutes=preparation,
            from_location=a_place,
            to_location=b_place,
            leave_by=trip.leave,
            free_from=start,
            source=trip.source,
            suggestions=suggestions,
        )

    if spare < 0:
        short = spell(-spare)
        # A later start only helps by whole trips when a timetable is involved.
        later = [f"Start {b.title} {short} later."] if trip.source != "schedule" else []
        return [
            conflict(
                "INSUFFICIENT_TRAVEL_TIME",
                "blocking",
                f"Not enough time to get from {a.title} to {b.title}: {short} short.",
                turn_down or [f"Leave {a.title} {short} earlier.", *later],
            )
        ], trip
    # Staying in one building, a short gap is just a short gap.
    if spare < buffer and trip.source != "same_place":
        return [
            conflict(
                "LIMITED_BUFFER",
                "warning",
                f"{a.title} to {b.title} is tight: {spell(spare)} to spare. "
                f"You asked for at least {spell(buffer)}.",
                [f"Leave {a.title} on time, or find a faster way there."],
            )
        ], trip
    return [], trip
