"""How long between two of the user's places? Their own estimate if given, else the schedule."""

import sqlite3
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from enum import Enum
from typing import Literal, Protocol

from app.journeys import Journey, Router
from app.planner.models import Plan, Way

BOARDING = timedelta(minutes=2)  # be at the stop this long before the first vehicle


@dataclass(frozen=True)
class Trip:
    """Door to door. `leave` is as late as possible for the time that was asked about."""

    leave: datetime
    arrive: datetime
    source: Literal["same_place", "your_estimate", "schedule"]
    journey: Journey | None = None
    way: Way | None = None  # for the user's own estimates

    @property
    def minutes(self) -> int:
        """As a reader would count them from the two clock times shown, which have no seconds."""
        return int(self.arrive.timestamp() // 60 - self.leave.timestamp() // 60)


class NoTrip(Enum):
    UNKNOWN = "unknown"  # no estimate, and no stop chosen for one of the places
    OUTSIDE_DATES = "outside_dates"  # the schedule says nothing about that day
    NO_SERVICE = "no_service"  # the schedule was searched and has no way there


class TravelFinder(Protocol):
    def arrive_by(self, origin: str, destination: str, when: datetime) -> Trip | NoTrip: ...
    def depart_after(self, origin: str, destination: str, when: datetime) -> Trip | NoTrip: ...


# Changing one shift re-checks the whole week, and most trips in it are the same as before.
# Entries hold two public stops and a time, nothing about who asked.
_recent: OrderedDict[tuple[object, ...], Journey | None] = OrderedDict()
KEEP = 2000


def _remember(
    key: tuple[object, ...], find: Callable[[], Journey | None]
) -> Journey | None:  # fmt: skip
    if key not in _recent:
        _recent[key] = find()
        if len(_recent) > KEEP:
            _recent.popitem(last=False)
    return _recent[key]


class Travel:
    """Implements TravelFinder. Without a schedule (`conn` is None), only estimates are used."""

    def __init__(self, plan: Plan, conn: sqlite3.Connection | None) -> None:
        self.known = {(t.from_id, t.to_id): t for t in plan.travel_times}
        self.places = {p.id: p for p in plan.locations}
        self.transfers = plan.settings.max_transfers
        self.step_free = plan.settings.step_free
        self.router = (
            None if conn is None else Router(conn, self.transfers, step_free=self.step_free)
        )
        if conn is not None:
            row = conn.execute("SELECT valid_from, valid_until FROM feed").fetchone()
            stops = [p.place_id for p in plan.locations if p.place_id]
            marks = ",".join("?" * len(stops))
            self.served = {
                r[0]
                for r in conn.execute(
                    f"SELECT place_id FROM places WHERE place_id IN ({marks})", stops
                )
            }
            self.covered = (date.fromisoformat(row[0]), date.fromisoformat(row[1]))

    def arrive_by(self, origin: str, destination: str, when: datetime) -> Trip | NoTrip:
        return self._find(origin, destination, when, arriving=True)

    def depart_after(self, origin: str, destination: str, when: datetime) -> Trip | NoTrip:
        return self._find(origin, destination, when, arriving=False)

    def _find(
        self, origin: str, destination: str, when: datetime, *, arriving: bool
    ) -> Trip | NoTrip:
        def fixed(
            minutes: int, source: Literal["same_place", "your_estimate"], way: Way | None = None
        ) -> Trip:
            span = timedelta(minutes=minutes)
            leave, arrive = (when - span, when) if arriving else (when, when + span)
            return Trip(leave, arrive, source, way=way)

        if origin == destination:
            return fixed(0, "same_place")
        own = self.known.get((origin, destination), self.known.get((destination, origin)))
        if own is not None:
            return fixed(own.minutes, "your_estimate", own.way)

        a, b = self.places[origin], self.places[destination]
        if self.router is None or not a.place_id or not b.place_id:
            return NoTrip.UNKNOWN
        if not {a.place_id, b.place_id} <= self.served:
            return NoTrip.UNKNOWN  # a newer schedule dropped or renamed this stop
        if a.place_id == b.place_id:
            return fixed(a.walk_minutes + b.walk_minutes, "your_estimate", "walk")
        if not self.covered[0] <= when.astimezone(self.router.tz).date() <= self.covered[1]:
            return NoTrip.OUTSIDE_DATES

        walk_there = timedelta(minutes=a.walk_minutes) + BOARDING
        walk_after = timedelta(minutes=b.walk_minutes)
        at_stop = when - walk_after if arriving else when + walk_there
        router, start, end = self.router, a.place_id, b.place_id
        journey = _remember(
            (router.feed, start, end, at_stop, self.transfers, self.step_free, arriving),
            lambda: router.best(start, end, at_stop, arriving=arriving),
        )
        if journey is None:
            return NoTrip.NO_SERVICE
        return Trip(
            journey.departure - walk_there, journey.arrival + walk_after, "schedule", journey
        )
