"""The packed timetable in memory, ready for RAPTOR.

GTFS groups trips into services ("weekdays", "Sundays", "school days only"), and a date is a set of
services. Weekdays share one huge service and differ in small ones, so each service is loaded once
and a date is searched as several layers. All of them fit, so nothing is ever thrown out.
"""

import sqlite3
from array import array
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from functools import cached_property
from operator import le
from threading import Lock

from app.raptor import Line, Lines, Walks
from app.routing import active_services


def _ints(blob: bytes) -> array[int]:
    numbers = array("i")
    numbers.frombytes(blob)
    return numbers


@dataclass(frozen=True)
class ServiceTimetable:
    forward: Lines
    last_second: int  # when its last vehicle arrives, in seconds of the service day

    @cached_property
    def mirrored(self) -> Lines:
        return _index([mirror(line) for line in self.forward.lines])


def mirror(line: Line) -> Line:
    """The same line with time running backwards. Boarding becomes alighting."""
    return Line(
        key=line.key,
        stops=line.stops[::-1],
        can_board=line.can_alight[::-1],
        can_alight=line.can_board[::-1],
        arrivals=[array("i", [-t for t in reversed(c)]) for c in reversed(line.departures)],
        departures=[array("i", [-t for t in reversed(c)]) for c in reversed(line.arrivals)],
        trips=line.trips[::-1],
        step_free=line.step_free,
    )


def _index(lines: list[Line]) -> Lines:
    at_stop: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for index, line in enumerate(lines):
        for position, stop in enumerate(line.stops):
            at_stop[stop].append((index, position))
    return Lines(lines, dict(at_stop))


def without_overtaking(
    trips: Sequence[tuple[int, Sequence[int], Sequence[int]]],
) -> list[list[int]]:
    """Split trips (sorted by first departure) into groups where none overtakes another.

    An express that passes a local breaks the binary search in RAPTOR, so it goes in its own group.
    """
    groups: list[list[int]] = []
    for index, (_, arrivals, departures) in enumerate(trips):
        for group in groups:
            _, last_arrivals, last_departures = trips[group[-1]]
            if all(map(le, last_departures, departures)) and all(
                map(le, last_arrivals, arrivals)
            ):  # fmt: skip
                group.append(index)
                break
        else:
            groups.append([index])
    return groups


def _load(conn: sqlite3.Connection, service: str) -> ServiceTimetable:
    # Trips a wheelchair can use are kept apart, so that a whole line either qualifies or does not.
    by_pattern: dict[tuple[int, bool], list[tuple[int, array[int], array[int]]]] = defaultdict(list)
    for pattern, step_free, trip, arrivals, departures in conn.execute(
        """SELECT p.pattern_key, t.step_free = 1, p.trip_key, p.arrivals, p.departures
           FROM trips t JOIN packed_trips p ON p.trip_key = t.trip_key
           WHERE t.service_id = ?""",
        (service,),
    ):
        by_pattern[pattern, bool(step_free)].append((trip, _ints(arrivals), _ints(departures)))
    lines = []
    last = 0
    patterns = {
        r[0]: r[1:]
        for r in conn.execute("SELECT pattern_key, stops, can_board, can_alight FROM patterns")
    }
    for (key, step_free), unsorted in sorted(by_pattern.items()):
        stops, board, alight = patterns[key]
        trips = sorted(unsorted, key=lambda t: (t[2][0], t[2][-1]))
        for group in without_overtaking(trips):
            chosen = [trips[i] for i in group]
            lines.append(
                Line(
                    key=key,
                    stops=_ints(stops),
                    can_board=board,
                    can_alight=alight,
                    arrivals=[array("i", c) for c in zip(*(t[1] for t in chosen), strict=True)],
                    departures=[array("i", c) for c in zip(*(t[2] for t in chosen), strict=True)],
                    trips=[t[0] for t in chosen],
                    step_free=step_free,
                )
            )
            last = max(last, lines[-1].arrivals[-1][-1])
    return ServiceTimetable(_index(lines), last)


_services: dict[tuple[str, str], ServiceTimetable] = {}
_walks: dict[str, tuple[Walks, Walks]] = {}
_lock = Lock()


def feed_id(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT sha256 || retrieved_at FROM feed").fetchone()
    return str(row[0])


def _service(conn: sqlite3.Connection, feed: str, service: str) -> ServiceTimetable:
    key = (feed, service)
    with _lock:
        if key not in _services:
            for old in [k for k in _services if k[0] != feed]:
                del _services[old]  # a new schedule was imported
            _services[key] = _load(conn, service)
        return _services[key]


def day_timetables(conn: sqlite3.Connection, feed: str, day: date) -> list[ServiceTimetable]:
    """The timetables that together make up a date. Empty when nothing runs."""
    found = [_service(conn, feed, s) for s in sorted(active_services(conn, day))]
    return [t for t in found if t.forward.lines]


def warm_up(conn: sqlite3.Connection) -> None:
    """Load everything ahead of the first question, which would otherwise wait for it."""
    feed = feed_id(conn)
    walking_changes(conn, feed)
    for (service,) in conn.execute("SELECT DISTINCT service_id FROM trips").fetchall():
        _ = _service(conn, feed, service).mirrored


def walking_changes(conn: sqlite3.Connection, feed: str) -> tuple[Walks, Walks]:
    """Walks between stops, and the same walks the other way round for backward searches."""
    with _lock:
        if feed not in _walks:
            _walks.clear()
            ahead: dict[int, list[tuple[int, int]]] = defaultdict(list)
            back: dict[int, list[tuple[int, int]]] = defaultdict(list)
            for a, b, seconds in conn.execute("SELECT from_stop, to_stop, seconds FROM walks"):
                ahead[a].append((b, seconds))
                back[b].append((a, seconds))
            _walks[feed] = (dict(ahead), dict(back))
        return _walks[feed]
