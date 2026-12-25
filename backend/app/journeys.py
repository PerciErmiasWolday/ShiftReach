"""Journeys with changes between two places, on the real calendar.

Turns places and instants into the stops, layers and seconds that raptor.py works with, and turns
its labels back into legs a person can follow. Knows nothing about shifts or HTTP.
"""

import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from zoneinfo import ZoneInfo

from app.gtfs_time import service_day_start
from app.labels import route_badge
from app.raptor import Found, Label, Layer, search
from app.routing import Leg
from app.timetable import day_timetables, feed_id, walking_changes

CHANGE_SECONDS = 120  # kept free at every change, on top of any walk
LONGEST_JOURNEY = timedelta(hours=4)


@dataclass(frozen=True)
class Journey:
    legs: tuple[Leg, ...]

    @property
    def departure(self) -> datetime:
        return self.legs[0].departure

    @property
    def arrival(self) -> datetime:
        return self.legs[-1].arrival

    @property
    def rides(self) -> int:
        return sum(leg.route is not None for leg in self.legs)


# (trip or None for a walk, from stop, to stop, departs, arrives)
RawLeg = tuple[int | None, int, int, int, int]


class Router:
    """Answers for one open schedule. Cheap to create: timetables are cached between requests."""

    def __init__(
        self, conn: sqlite3.Connection, max_transfers: int = 2, *, step_free: bool = False
    ) -> None:
        self.conn = conn
        self.max_rides = max_transfers + 1
        self.feed = feed_id(conn)
        row = conn.execute("SELECT timezone FROM feed").fetchone()
        self.tz = ZoneInfo(row["timezone"])
        self.walks, self.walks_back = walking_changes(conn, self.feed)
        # Stops the agency says nothing about are left out too: a guess could strand someone.
        self.barred = (
            {r[0] for r in conn.execute("SELECT stop_key FROM stops WHERE step_free IS NOT 1")}
            if step_free
            else None
        )

    def _stops(self, place_id: str) -> set[int]:
        found = self.conn.execute("SELECT stop_key FROM stops WHERE place_id = ?", (place_id,))
        return {r[0] for r in found} - (self.barred or set())

    def _layers(self, begin: int, end: int, *, backwards: bool) -> list[Layer]:
        """The service days with a vehicle running at some point between two instants.

        Yesterday's belongs here too: its last trains run after midnight.
        """
        layers = []
        day = datetime.fromtimestamp(begin, self.tz).date() - timedelta(days=2)
        last = datetime.fromtimestamp(end, self.tz).date()
        while day <= last:
            start = int(service_day_start(day, self.tz).timestamp())
            for timetable in day_timetables(self.conn, self.feed, day):
                if start + timetable.last_second >= begin:
                    layers.append(
                        Layer(timetable.mirrored, -start)
                        if backwards
                        else Layer(timetable.forward, start)
                    )
            day += timedelta(days=1)
        return layers

    def _raw(
        self, origin: str, destination: str, time: int, span: int, *, backwards: bool
    ) -> list[list[RawLeg]]:
        """Best journeys leaving after `time`, or reaching the destination before it."""
        if backwards:
            found = search(
                self._layers(time - span, time, backwards=True),
                self.walks_back,
                dict.fromkeys(self._stops(destination), -time),
                self._stops(origin),
                max_rides=self.max_rides,
                change_seconds=CHANGE_SECONDS,
                latest=-time + span,
                barred=self.barred,
            )
            return [_walk_at_once([_flip(leg) for leg in _legs(f)]) for f in found]
        found = search(
            self._layers(time, time + span, backwards=False),
            self.walks,
            dict.fromkeys(self._stops(origin), time),
            self._stops(destination),
            max_rides=self.max_rides,
            change_seconds=CHANGE_SECONDS,
            latest=time + span,
            barred=self.barred,
        )
        return [_legs(f)[::-1] for f in found]

    def depart_after(
        self, origin: str, destination: str, when: datetime, within: timedelta = LONGEST_JOURNEY
    ) -> list[Journey]:
        """Journeys from `when`, fewest rides first. Each extra ride arrives earlier.

        Each one leaves as late as it can while still arriving at that time, so nobody waits at
        the stop for no reason.
        """
        span = int(within.total_seconds())
        journeys = []
        for legs in self._raw(
            origin, destination, _ceil(when.timestamp()), span, backwards=False
        ):  # fmt: skip
            rides = _rides(legs)
            later = self._raw(origin, destination, legs[-1][4], span, backwards=True)
            same = [x for x in later if _rides(x) <= rides]
            journeys.append(self._describe(max([legs, *same], key=lambda x: x[0][3])))
        return journeys

    def arrive_by(
        self, origin: str, destination: str, when: datetime, within: timedelta = LONGEST_JOURNEY
    ) -> list[Journey]:
        """Journeys there by `when`, fewest rides first. Each extra ride leaves later."""
        span = int(within.total_seconds())
        journeys = []
        for legs in self._raw(origin, destination, int(when.timestamp()), span, backwards=True):
            rides = _rides(legs)
            sooner = self._raw(origin, destination, legs[0][3], span, backwards=False)
            same = [x for x in sooner if _rides(x) <= rides]
            journeys.append(self._describe(min([legs, *same], key=lambda x: x[-1][4])))
        return journeys

    def best(
        self, origin: str, destination: str, when: datetime, *, arriving: bool
    ) -> Journey | None:
        """The single best journey: latest departure to be there by `when`, or earliest arrival
        when leaving at `when`. The stops must exist, or there is nothing to find."""
        span = int(LONGEST_JOURNEY.total_seconds())
        time = int(when.timestamp()) if arriving else _ceil(when.timestamp())
        first = self._raw(origin, destination, time, span, backwards=arriving)
        if not first:
            return None
        legs = first[-1]
        # Search back the other way to squeeze out waiting that does not help.
        if arriving:
            again = self._raw(origin, destination, legs[0][3], span, backwards=False)
            legs = min([legs, *again], key=lambda x: (x[-1][4], _rides(x)))
        else:
            again = self._raw(origin, destination, legs[-1][4], span, backwards=True)
            legs = max([legs, *again], key=lambda x: (x[0][3], -_rides(x)))
        return self._describe(legs)

    def every_journey(
        self, origin: str, destination: str, begin: datetime, end: datetime, within: timedelta
    ) -> list[Journey]:
        """Every journey worth taking that leaves between two times, plus the first one after.

        "Worth taking" means no other journey leaves later and arrives as early. Find the earliest
        arrival from `begin`, then the latest departure that still makes it. Step just past that
        departure and repeat. Each round finds one journey, and gaps in service cost nothing.
        """
        span = int(within.total_seconds())
        found = []
        time, stop_after = _ceil(begin.timestamp()), end.timestamp()
        while time <= stop_after:
            ahead = self._raw(origin, destination, time, span, backwards=False)
            if not ahead:
                break
            back = self._raw(origin, destination, ahead[-1][-1][4], span, backwards=True)
            legs = max([ahead[-1], *back], key=lambda x: x[0][3])
            found.append(self._describe(legs))
            if not _rides(legs):
                break  # walking the whole way works at any time
            time = legs[0][3] + 1
        return found

    def _describe(self, raw: list[RawLeg]) -> Journey:
        legs = []
        for trip, a, b, departs, arrives in raw:
            names = dict(
                self.conn.execute(
                    "SELECT stop_key, stop_name FROM stops WHERE stop_key IN (?, ?)", (a, b)
                ).fetchall()
            )
            route, headsign = None, ""
            if trip is not None:
                r = self.conn.execute(
                    """SELECT t.headsign, r.* FROM trips t JOIN routes r USING (route_id)
                       WHERE t.trip_key = ?""",
                    (trip,),
                ).fetchone()
                headsign = r["headsign"]
                route = route_badge(
                    r["route_type"], r["short_name"], r["long_name"], r["color"], r["text_color"]
                )
            legs.append(
                Leg(
                    datetime.fromtimestamp(departs, UTC),
                    datetime.fromtimestamp(arrives, UTC),
                    names[a],
                    names[b],
                    route,
                    headsign,
                )
            )
        return Journey(tuple(legs))


def _ceil(timestamp: float) -> int:
    return -int(-timestamp // 1)


def _rides(legs: list[RawLeg]) -> int:
    return sum(leg[0] is not None for leg in legs)


def _flip(leg: RawLeg) -> RawLeg:
    trip, a, b, departs, arrives = leg
    return trip, b, a, -arrives, -departs


def _walk_at_once(legs: list[RawLeg]) -> list[RawLeg]:
    """Searching backwards puts a walk between two vehicles as late as possible, which looks as if
    there were no time to spare. Start it on getting off, so the spare time shows as waiting."""
    for i in range(1, len(legs) - 1):
        trip, a, b, departs, arrives = legs[i]
        if trip is None:
            legs[i] = (trip, a, b, legs[i - 1][4], legs[i - 1][4] + arrives - departs)
    return legs


def _legs(found: Found) -> list[RawLeg]:
    """Follow the labels back from the target. The last leg comes first."""
    legs: list[RawLeg] = []
    stop = found.stop
    label: Label | None = found.label
    while label is not None:
        if label.walk_from is not None:
            legs.append((None, label.walk_from, stop, label.time - label.walk_seconds, label.time))
            stop = label.walk_from
        if label.ride is None:
            break
        ride = label.ride
        boarded = ride.line.stops[ride.board]
        legs.append((ride.line.trips[ride.trip], boarded, stop, ride.departs, ride.arrives))
        stop = boarded
        label = label.boarded_from
    # A walk to the first stop should end as the vehicle leaves, not long before.
    if len(legs) > 1 and legs[-1][0] is None:
        trip, a, b, departs, arrives = legs[-1]
        wait = legs[-2][3] - arrives
        legs[-1] = (trip, a, b, departs + wait, arrives + wait)
    return legs


def changes(journey: Journey) -> list[timedelta]:
    """Time between getting off one vehicle and the next one leaving."""
    rides = [leg for leg in journey.legs if leg.route is not None]
    return [b.departure - a.arrival for a, b in pairwise(rides)]
