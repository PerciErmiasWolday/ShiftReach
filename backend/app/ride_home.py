"""LastBusHome: can I get home after this shift, and how late can I leave?

The clock for one evening:

    shift ends -> closing up -> (staying late) -> walk to stop -> wait -> ride -> walk home

Only "staying late" is unknown, so we ask the same question for every whole minute of it from 0
to MAX_DELAY. That is a few hundred cheap checks against rides already in memory. A binary search
would be faster and wrong: staying later can turn "no" back into "yes", because it shortens a wait
that was over the rider's limit.
"""

import sqlite3
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.errors import AppError
from app.gtfs_time import local_instant
from app.journeys import Journey, Router
from app.routing import (
    Leg,
    Place,
    Ride,
    active_services,
    direct_route_exists,
    find_rides,
    get_place,
)

MAX_DELAY = 240  # minutes of staying late that we examine
LOOK_AROUND = timedelta(hours=12)  # how far to look for "the one you missed" and "the next one"
FEW_RIDES = 2
LITTLE_SLACK = 30  # minutes


@dataclass(frozen=True)
class Limits:
    closing_minutes: int
    walk_to_stop_minutes: int
    walk_home_minutes: int
    boarding_buffer_minutes: int
    max_wait_minutes: int
    max_commute_minutes: int


@dataclass(frozen=True)
class Evening:
    """When things happen if the rider leaves work `delay` minutes late."""

    released: datetime  # shift end plus closing up
    limits: Limits

    def leaves_work(self, delay: int) -> datetime:
        return self.released + timedelta(minutes=delay)

    def reaches_stop(self, delay: int) -> datetime:
        return self.leaves_work(delay) + timedelta(minutes=self.limits.walk_to_stop_minutes)

    def gets_home(self, ride: Ride) -> datetime:
        return ride.arrival + timedelta(minutes=self.limits.walk_home_minutes)

    def can_board(self, ride: Ride, delay: int) -> bool:
        buffer = timedelta(minutes=self.limits.boarding_buffer_minutes)
        return ride.departure >= self.reaches_stop(delay) + buffer

    def wait_ok(self, ride: Ride, delay: int) -> bool:
        limit = timedelta(minutes=self.limits.max_wait_minutes)
        return ride.departure - self.reaches_stop(delay) <= limit

    def commute_ok(self, ride: Ride, delay: int) -> bool:
        limit = timedelta(minutes=self.limits.max_commute_minutes)
        return self.gets_home(ride) - self.leaves_work(delay) <= limit

    def works(self, ride: Ride, delay: int) -> bool:
        return (
            self.can_board(ride, delay)
            and self.wait_ok(ride, delay)
            and self.commute_ok(ride, delay)
        )


NOT_STEP_FREE = {
    "no": "the agency says there is no step-free access.",
    "unknown": "the agency does not say whether it is step-free, so it was not used.",
    "partly": "only some of its platforms are step-free. Only those were used.",
}
ELEVATORS = (
    "Only trips marked step-free were used. The schedule does not know when an elevator is out of "
    "service, so check with the agency before you leave."
)


@dataclass(frozen=True)
class Scenario:
    delay_minutes: int
    options: list[int]  # indexes into Analysis.rides
    best: int | None  # the option that gets home first


@dataclass(frozen=True)
class Problem:
    """Why nothing works at a given delay."""

    code: str
    delay_minutes: int
    reaches_stop: datetime
    missed: Ride | None  # the last one to leave before the rider could board
    next: Ride | None  # the next one they could physically board


@dataclass(frozen=True)
class Analysis:
    status: str
    origin: Place
    destination: Place
    evening: Evening
    shift_end: datetime
    rides: list[Ride]
    scenarios: list[Scenario]
    max_delay_minutes: int | None  # None when leaving on time already fails
    reached_horizon: bool  # still fine at MAX_DELAY: we never saw service stop
    last_ride: int | None  # latest usable departure before the first gap
    rides_before_gap: int
    resumes_at_delay: int | None  # staying even later works again from here
    problem: Problem | None
    notes: list[str]


def analyze(
    conn: sqlite3.Connection,
    origin_id: str,
    destination_id: str,
    shift_end_date: date,
    shift_end_time: time,
    limits: Limits,
    max_transfers: int = 0,
    *,
    step_free: bool = False,
) -> Analysis:
    """With `max_transfers`, journeys with changes fill in whenever direct rides leave a gap."""
    if origin_id == destination_id:
        raise AppError("INVALID_LOCATION", "Work and home are the same stop. Choose two stops.")
    origin, destination = get_place(conn, origin_id), get_place(conn, destination_id)
    feed = conn.execute("SELECT * FROM feed").fetchone()
    tz = ZoneInfo(feed["timezone"])

    try:
        shift_end = local_instant(shift_end_date, shift_end_time, tz)
    except ValueError as error:
        raise AppError("INVALID_SHIFT", str(error)) from error

    evening = Evening(shift_end + timedelta(minutes=limits.closing_minutes), limits)

    def result(status: str, problem: Problem | None = None, notes: list[str] | None = None,
               rides: list[Ride] | None = None, scenarios: list[Scenario] | None = None,
               ) -> Analysis:  # fmt: skip
        return _summarize(
            status, origin, destination, evening, shift_end, rides or [], scenarios or [],
            problem, notes or [],
        )  # fmt: skip

    valid_from = date.fromisoformat(feed["valid_from"])
    valid_until = date.fromisoformat(feed["valid_until"])
    if not valid_from <= shift_end_date <= valid_until:
        return result("OUTSIDE_DATA_COVERAGE")

    first, last = evening.reaches_stop(0), evening.reaches_stop(MAX_DELAY)
    rides = find_rides(
        conn, origin_id, destination_id, first - LOOK_AROUND, last + LOOK_AROUND,
        step_free=step_free,
    )  # fmt: skip
    scenarios = [_scenario(evening, rides, delay) for delay in range(MAX_DELAY + 1)]
    notes = []
    if step_free:
        notes = [f"{p.name}: {NOT_STEP_FREE[p.step_free]}" for p in (origin, destination)
                 if p.step_free in NOT_STEP_FREE]  # fmt: skip
        notes.append(ELEVATORS)
    if max_transfers and any(s.best is None for s in scenarios):
        journeys = Router(conn, max_transfers, step_free=step_free).every_journey(
            origin_id, destination_id, first, last, LOOK_AROUND
        )
        if any(j.rides == 0 for j in journeys):
            walk = -int(-(journeys[-1].arrival - journeys[-1].departure).total_seconds() // 60)
            notes.append(f"These two stops are close: about {walk} minutes on foot.")
        rides += [_as_ride(j) for j in journeys if j.rides > 1]
        rides.sort(key=lambda r: (r.departure, r.arrival))
        scenarios = [_scenario(evening, rides, delay) for delay in range(MAX_DELAY + 1)]
    elif not max_transfers and not rides:
        if not direct_route_exists(conn, origin_id, destination_id):
            return result("UNSUPPORTED_ROUTING")
    broken = next((s.delay_minutes for s in scenarios if s.best is None), None)
    problem = None if broken is None else _explain(evening, rides, broken)

    window_dates = {t.astimezone(tz).date() for t in (first, last + LOOK_AROUND)}
    if any(not valid_from <= d <= valid_until for d in window_dates):
        notes.append(
            f"The schedule only covers {valid_from} to {valid_until}, so service near the edge "
            "of that range may be missing."
        )
    if not active_services(conn, shift_end_date):
        notes.append(f"The schedule lists no service at all on {shift_end_date}.")
    return result("", problem, notes, rides, scenarios)


def _as_ride(journey: Journey) -> Ride:
    """A journey with changes, in the shape the evening's rules already understand."""
    first = next(leg for leg in journey.legs if leg.route)
    return Ride(
        trip_id="",
        service_date=journey.departure.date(),
        departure=journey.departure,
        arrival=journey.arrival,
        from_stop=journey.legs[0].from_stop,
        to_stop=journey.legs[-1].to_stop,
        headsign=first.headsign,
        route=first.route or {},
        legs=journey.legs,
    )


def legs_of(ride: Ride) -> tuple[Leg, ...]:
    return ride.legs or (
        Leg(
            ride.departure, ride.arrival, ride.from_stop, ride.to_stop, ride.route, ride.headsign
        ),
    )  # fmt: skip


def _scenario(evening: Evening, rides: list[Ride], delay: int) -> Scenario:
    options = [i for i, ride in enumerate(rides) if evening.works(ride, delay)]
    # First home wins. On a tie prefer the later departure: less standing at the stop.
    best = min(
        options, key=lambda i: (rides[i].arrival, -rides[i].departure.timestamp()), default=None
    )
    return Scenario(delay, options, best)


def _explain(evening: Evening, rides: list[Ride], delay: int) -> Problem:
    boardable = [r for r in rides if evening.can_board(r, delay)]
    missed = [r for r in rides if not evening.can_board(r, delay)]
    if not boardable:
        code = "NO_LATER_SERVICE"
    elif any(evening.wait_ok(r, delay) for r in boardable):
        code = "MAXIMUM_COMMUTE_EXCEEDED"
    else:
        code = "MAXIMUM_WAIT_EXCEEDED"
    return Problem(
        code,
        delay,
        evening.reaches_stop(delay),
        missed[-1] if missed else None,
        boardable[0] if boardable else None,
    )


def _summarize(
    status: str,
    origin: Place,
    destination: Place,
    evening: Evening,
    shift_end: datetime,
    rides: list[Ride],
    scenarios: list[Scenario],
    problem: Problem | None,
    notes: list[str],
) -> Analysis:
    gap = problem.delay_minutes if problem else len(scenarios)
    before_gap = scenarios[:gap]
    usable = sorted({i for s in before_gap for i in s.options})
    max_delay = gap - 1 if before_gap else None
    reached_horizon = bool(scenarios) and problem is None
    if not status:
        if max_delay is None:
            status = "NO_RETURN_OPTION"
        elif max_delay < LITTLE_SLACK or len(usable) <= FEW_RIDES:
            status = "LIMITED_OPTIONS"
        else:
            status = "FEASIBLE"
    return Analysis(
        status=status,
        origin=origin,
        destination=destination,
        evening=evening,
        shift_end=shift_end.astimezone(UTC),
        rides=rides,
        scenarios=scenarios,
        max_delay_minutes=max_delay,
        reached_horizon=reached_horizon,
        last_ride=usable[-1] if usable else None,
        rides_before_gap=len(usable),
        resumes_at_delay=next(
            (s.delay_minutes for s in scenarios[gap:] if s.best is not None), None
        ),
        problem=problem,
        notes=notes,
    )
