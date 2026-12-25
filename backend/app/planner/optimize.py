"""Which optional shifts are worth taking?

The decisions are made in time order. After each commitment we keep the best ways to have got this
far, as labels. Two partial schedules that end in the same situation (same place, same last
shift) have the same future, so if one is at least as good in every way that matters, the other can
be dropped. What "matters" depends on the priority: for the highest pay it is one number, for the
best pay per hour it is money and time.

Confirmed commitments are never decisions: every schedule contains all of them. Whether two
commitments can follow each other is decided by conflicts.connect, the same rule used everywhere.
"""

import sqlite3
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from datetime import date, timedelta
from decimal import Decimal
from functools import cache
from typing import Any, Literal, NamedTuple
from zoneinfo import ZoneInfo

from app.limits import check_time
from app.planner.calendar import ONE_DAY, Occurrence, expand
from app.planner.commute import is_for_work, price, travel_day
from app.planner.conflicts import (
    GOES_HOME_AFTER,
    LONGEST_WAIT,
    VEHICLES,
    Conflict,
    Journey,
    check_rest,
    check_travel,
    check_vehicles,
    connect,
    find_overlaps,
    move_vehicle,
)
from app.planner.earnings import ZERO, pay_for
from app.planner.models import Plan
from app.planner.travel import NoTrip, Travel, Trip

Priority = Literal["pay", "after_travel", "hourly", "goal", "employer"]
MOST_LABELS = 4000  # per step; beyond this the answer may not be the very best


@dataclass(frozen=True)
class Label:
    gross: Decimal = ZERO
    cost: Decimal = ZERO
    preferred: Decimal = ZERO  # part of gross, from the favoured job
    paid: int = 0
    travel: int = 0
    taken: tuple[str, ...] = ()  # keys of optional shifts
    # The situation, which decides what can come next:
    # In-person commitments with no onward trip yet. Normally one; more when confirmed ones overlap.
    waiting: tuple[int, ...] = ()
    last_shift: int | None = None
    last_taken: int | None = None
    online: tuple[int, ...] = ()  # online commitments that a coming trip must fit around
    parked: tuple[str | None, ...] = ()  # where each vehicle in `Optimizer.ways` is

    @property
    def situation(self) -> tuple[Any, ...]:
        return self.waiting, self.last_shift, self.last_taken, self.online, self.parked

    @property
    def net(self) -> Decimal:
        return self.gross - self.cost

    @property
    def busy(self) -> int:
        return self.paid + self.travel


class Edge(NamedTuple):
    """One trip in a schedule, with what it adds to the working week."""

    possible: bool
    minutes: int
    cost: Decimal
    journey: Journey | None


@dataclass(frozen=True)
class Choice:
    taken: tuple[str, ...]
    exact: bool  # False if the search had to be cut short


def confirmed(shift: Occurrence) -> Occurrence:
    return replace(shift, commitment=shift.commitment.model_copy(update={"status": "confirmed"}))


class Optimizer:
    def __init__(
        self, plan: Plan, start: date, days: int, conn: sqlite3.Connection | None, *,
        target: Decimal | None = None, employer_id: str | None = None,
        not_before: date | None = None,
    ) -> None:  # fmt: skip
        self.plan = plan
        self.tz = ZoneInfo(plan.settings.timezone)
        self.dates = {start + timedelta(days=i) for i in range(days)}
        self.target = target
        self.employer_id = employer_id
        self.finder = Travel(plan, conn)
        # Only the vehicles this plan uses: following the others would keep equal schedules apart.
        used = {t.way for t in plan.travel_times}
        self.ways = [way for way in VEHICLES if way in used]
        self.names = {p.id: p.name for p in plan.locations}
        everything = expand(plan, start - ONE_DAY, start + timedelta(days=days))
        self.firm = [o for o in everything if o.firm]
        self.offers = [
            o
            for o in everything
            if not o.firm and o.date in self.dates and (not_before is None or o.date >= not_before)
        ]
        self.optional = {o.key for o in self.offers}
        # From here on every item is treated as attended.
        self.items = sorted(
            self.firm + [confirmed(o) for o in self.offers], key=lambda o: (o.start, o.end, o.key)
        )
        self.by_key = {o.key: o for o in self.items}
        found = self._found([])
        self.already = {c.id for c in found}
        # When confirmed commitments overlap, there is no one order to follow a car or bike in, so
        # the search cannot tell where it is. It then keeps every combination and leaves the
        # vehicles to the full rules, which judge the finished week.
        placed = {o.key for o in self.firm if o.commitment.location_id and not o.commitment.online}
        self.tangled = bool(self.ways) and any(
            c.type in ("OVERLAP", "PROTECTED_OVERLAP") and placed.issuperset(c.keys) for c in found
        )
        self.edge = cache(self._edge)
        self.home_edge = cache(self._home_edge)
        self._paid = {o.key: self._pay(o) for o in self.items}

    # ---- the real rules, for checking an answer

    def _found(self, taken: Iterable[str]) -> list[Conflict]:
        """Everything worth saying about the confirmed schedule with these shifts added."""
        chosen = [self.by_key[k] for k in taken]
        items = sorted(self.firm + chosen, key=lambda o: (o.start, o.end, o.key))
        travel, journeys = check_travel(items, self.plan, self.finder)
        found = find_overlaps(items) + travel
        found += check_rest(items, self.plan.settings.min_rest_minutes)
        return found + check_vehicles(journeys, self.plan)

    def brings(self, taken: Iterable[str]) -> list[Conflict]:
        """What these shifts bring with them that was not already there without them."""
        return [c for c in self._found(taken) if c.id not in self.already]

    def problems(self, taken: Iterable[str]) -> list[Conflict]:
        """The part of that which is a reason not to take them.

        Two things are only warnings about shifts already accepted, but reasons not to add one: too
        little rest, and needing a car or bike that is somewhere else.
        """
        reasons = ("SHORT_REST", "VEHICLE_ELSEWHERE")
        return [c for c in self.brings(taken) if c.severity == "blocking" or c.type in reasons]

    def over_limit(self, taken: Iterable[str]) -> bool:
        limit = self.plan.settings.max_week_minutes
        if limit is None:
            return False
        chosen = sum(self.pay(self.by_key[k])[1] for k in taken)
        # Someone already over the limit gets no more shifts.
        return chosen > 0 and chosen + sum(self.pay(o)[1] for o in self.firm) > limit

    # ---- the pieces a schedule is made of

    def pay(self, o: Occurrence) -> tuple[Decimal, int]:
        return self._paid[o.key]

    def _pay(self, o: Occurrence) -> tuple[Decimal, int]:
        if not o.is_shift:
            return ZERO, 0
        parts = [p for p in pay_for(o, self.tz) if p.date in self.dates]
        return sum((p.gross or ZERO for p in parts), ZERO), sum(p.minutes for p in parts)

    def _travel(self, journey: Journey) -> tuple[int, Decimal]:
        counts = is_for_work(journey, self.by_key) and (
            travel_day(journey, self.by_key) in self.dates
        )
        if journey.trip is None or not counts:
            return 0, ZERO
        return journey.trip.minutes, price(journey, self.plan) or ZERO

    def _home_edge(self, index: int, *, leaving: bool) -> Edge:
        """Home to a commitment, or back."""
        o, home = self.items[index], self.plan.settings.home_location_id
        place = o.commitment.location_id or ""
        if home is None:
            return Edge(True, 0, ZERO, None)
        ends: tuple[str | None, str | None, str, str]
        if leaving:
            found = self.finder.depart_after(place, home, o.free_from)
            stuck = isinstance(found, Trip) and found.leave - o.free_from > LONGEST_WAIT
            ends = (o.key, None, place, home)
        else:
            found = self.finder.arrive_by(home, place, o.ready_by)
            stuck = False
            ends = (None, o.key, home, place)
        possible = o.key not in self.optional or not (stuck or found is NoTrip.NO_SERVICE)
        start, end, origin, destination = ends
        trip = found if isinstance(found, Trip) else None
        journey = Journey(start, end, origin, destination, trip)
        return Edge(possible, *self._travel(journey), journey)

    def _edge(self, a: int, b: int, online: tuple[int, ...]) -> Edge:
        """From one commitment straight to the next."""
        first, second = self.items[a], self.items[b]
        between = [
            o
            for o in (self.items[i] for i in online)
            if o.end > first.free_from and o.start < second.ready_by
        ]
        conflicts, trip = connect(first, second, between, self.finder, self.names, 0)
        involved = {first.key, second.key} & self.optional
        possible = not (involved and any(c.severity == "blocking" for c in conflicts))
        journey = Journey(
            first.key, second.key, first.commitment.location_id or "",
            second.commitment.location_id or "", trip,
        )  # fmt: skip
        return Edge(possible, *self._travel(journey), journey)

    def _drive(self, parked: tuple[str | None, ...], trips: list[Edge]) -> tuple[Any, ...] | None:
        """Where the vehicles are after these trips. None if one was needed but not there, unless
        the confirmed schedule already had that problem."""
        if self.tangled:
            return parked
        places = list(parked)
        for n, way in enumerate(self.ways):
            for journey in (t.journey for t in trips if t.journey):
                places[n], elsewhere = move_vehicle(places[n], way, journey)
                keys = [k for k in (journey.from_key, journey.to_key) if k]
                if elsewhere and ":".join(["VEHICLE_ELSEWHERE", *keys]) not in self.already:
                    return None
        return tuple(places)

    # ---- the search

    def _attend(self, label: Label, index: int) -> Label | None:
        check_time()
        o = self.items[index]
        optional = o.key in self.optional
        if label.last_taken is not None and o.start < self.items[label.last_taken].end:
            return None
        rest = self.plan.settings.min_rest_minutes
        if o.is_shift and rest and label.last_shift is not None:
            before = self.items[label.last_shift]
            involved = {before.key, o.key} & self.optional
            gap = o.start - before.free_from
            if involved and before.date != o.date and timedelta(0) <= gap < timedelta(minutes=rest):
                return None
        minutes, cost = 0, ZERO
        waiting, online, parked = label.waiting, label.online, label.parked
        if o.commitment.online:
            online = (*online, index)
        elif o.commitment.location_id:
            # The same steps as conflicts.check_travel: go on to the next commitment that starts
            # after this one ends, or home when that is a long time away.
            trips = []
            still, arrived = [], False
            for i in waiting:
                gap = o.start - self.items[i].end
                if gap > GOES_HOME_AFTER:
                    trips.append(self.home_edge(i, leaving=True))
                elif gap >= timedelta(0):
                    trips.append(self.edge(i, index, online))
                    arrived = True
                else:
                    still.append(i)
            if not arrived:
                trips.append(self.home_edge(index, leaving=False))
            moved = self._drive(parked, trips)
            if moved is None or not all(t.possible for t in trips):
                return None
            parked = moved
            minutes = sum(t.minutes for t in trips)
            cost = sum((t.cost for t in trips), ZERO)
            waiting = (*still, index)
            free = min(self.items[i].free_from for i in waiting)
            online = tuple(i for i in online if self.items[i].end > free)
        gross, paid = self.pay(o)
        favoured = o.commitment.employer_id == self.employer_id
        return Label(
            gross=label.gross + gross,
            cost=label.cost + cost,
            preferred=label.preferred + (gross if favoured else ZERO),
            paid=label.paid + paid,
            travel=label.travel + minutes,
            taken=(*label.taken, o.key) if optional else label.taken,
            waiting=waiting,
            last_shift=index if o.is_shift else label.last_shift,
            last_taken=index if optional else label.last_taken,
            online=online,
            parked=parked,
        )

    def _worth(self, priority: Priority) -> Callable[[Label], tuple[Any, ...]]:
        """What to compare partial schedules by. Higher is better in every position.

        Each position is a number or a tuple compared left to right. Both keep their order when the
        same amount is added to two labels, which is what makes dropping the worse one safe.
        """
        capped = self.plan.settings.max_week_minutes is not None

        def worth(x: Label) -> tuple[Any, ...]:
            limit = (-x.paid,) if capped else ()
            if priority == "pay":
                return ((x.gross, -x.travel, -len(x.taken)), *limit)
            if priority == "after_travel":
                return ((x.net, -x.travel, -len(x.taken)), *limit)
            if priority == "employer":
                return ((x.preferred, x.gross, -x.travel), *limit)
            if priority == "hourly":
                return (x.net, -x.busy, *limit)
            return (x.gross, -x.busy, *limit)

        return worth

    def _rank(self, priority: Priority, x: Label) -> tuple[Any, ...]:
        """How good a complete schedule is."""
        if priority == "hourly":
            # When travel costs more than the pay, spreading the loss over more hours is no gain, so
            # such schedules are compared by the loss itself.
            return (x.net / x.busy if x.busy and x.net > 0 else x.net, x.net)
        if priority == "goal":
            if self.target is not None and x.gross >= self.target:
                return (1, -x.busy, x.gross)
            return (0, x.gross, -x.busy)
        return tuple(self._worth(priority)(x)[0])

    def best(self, priority: Priority) -> Choice:
        worth = self._worth(priority)
        labels = [Label(parked=(self.plan.settings.home_location_id,) * len(self.ways))]
        exact = True
        for index, o in enumerate(self.items):
            optional = o.key in self.optional
            if optional and self.problem_with_confirmed(o.key):
                continue
            reached = [y for x in labels if (y := self._attend(x, index)) is not None]
            if optional:
                reached += labels
                limit = self.plan.settings.max_week_minutes
                if limit is not None:
                    reached = [x for x in reached if not self.over_limit(x.taken)]
            labels = (reached if self.tangled else _undominated(reached, worth)) or labels
            if len(labels) > MOST_LABELS:
                exact = False
                labels = sorted(labels, key=lambda x: self._rank(priority, x))[-MOST_LABELS:]
        finished = []
        for x in labels:
            home = [self.home_edge(i, leaving=True) for i in x.waiting]
            if all(t.possible for t in home) and self._drive(x.parked, home) is not None:
                minutes, cost = sum(t.minutes for t in home), sum((t.cost for t in home), ZERO)
                finished.append(replace(x, travel=x.travel + minutes, cost=x.cost + cost))
        finished.sort(key=lambda x: self._rank(priority, x), reverse=True)
        for x in finished:
            check_time()
            # The search looks at neighbours. Confirm the whole week with the full rules.
            if not self.problems(x.taken):
                return Choice(x.taken, exact)
        return Choice((), False)

    @cache  # noqa: B019 - an Optimizer lives for one request
    def problem_with_confirmed(self, key: str) -> Conflict | None:
        """Why this shift cannot be taken even on its own, if so."""
        overlap = [
            c
            for c in find_overlaps(
                sorted([*self.firm, self.by_key[key]], key=lambda o: (o.start, o.end, o.key))
            )
            if key in c.keys
        ]
        return overlap[0] if overlap else None


def _undominated(labels: list[Label], worth: Callable[[Label], tuple[Any, ...]]) -> list[Label]:
    """Drop every label that another in the same situation matches or beats in all respects."""
    groups: dict[tuple[Any, ...], list[tuple[tuple[Any, ...], Label]]] = {}
    for x in labels:
        groups.setdefault(x.situation, []).append((worth(x), x))
    kept = []
    for group in groups.values():
        # Best first, so a label can only be beaten by one already kept.
        group.sort(key=lambda pair: pair[0], reverse=True)
        front: list[tuple[Any, ...]] = []
        for value, x in group:
            check_time()
            if not any(all(f >= v for f, v in zip(w, value, strict=True)) for w in front):
                front.append(value)
                kept.append(x)
    return kept
