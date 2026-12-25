"""Direct-route search: which vehicles go from A to B without changing?

This module knows nothing about HTTP, shifts or wages.
"""

import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.errors import AppError
from app.gtfs_time import service_day_start
from app.labels import route_badge, search_words

DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


@dataclass(frozen=True)
class Place:
    place_id: str
    name: str
    is_station: bool
    routes: list[dict[str, str]]
    step_free: str = "unknown"  # yes, partly (only some platforms), no, unknown


@dataclass(frozen=True)
class Leg:
    """One ride, or one walk between stops (route is None)."""

    departure: datetime
    arrival: datetime
    from_stop: str
    to_stop: str
    route: dict[str, str] | None = None
    headsign: str = ""


@dataclass(frozen=True)
class Ride:
    """A way to the destination that leaves at a fixed time. Times are UTC instants.

    `legs` is filled in only when there is a change on the way.
    """

    trip_id: str
    service_date: date
    departure: datetime
    arrival: datetime
    from_stop: str
    to_stop: str
    headsign: str
    route: dict[str, str]
    legs: tuple[Leg, ...] = ()


def _place(row: sqlite3.Row) -> Place:
    return Place(
        row["place_id"],
        row["name"],
        bool(row["is_station"]),
        json.loads(row["routes"]),
        row["step_free"],
    )


def get_place(conn: sqlite3.Connection, place_id: str) -> Place:
    row = conn.execute("SELECT * FROM places WHERE place_id = ?", (place_id,)).fetchone()
    if row is None:
        raise AppError("STOP_NOT_FOUND", "That stop is not in the current schedule.", 404)
    return _place(row)


def search_places(conn: sqlite3.Connection, query: str, limit: int = 8) -> list[Place]:
    """Every typed word must start a word in the stop's name. Stations come first."""
    words = search_words(query).split()
    if not words:
        return []
    where = " AND ".join("search_text LIKE ?" for _ in words)
    rows = conn.execute(
        f"""SELECT * FROM places WHERE routes != '[]' AND {where}
            ORDER BY is_station DESC, search_text NOT LIKE ?,
                     json_array_length(routes) DESC, name
            LIMIT ?""",
        [*(f"% {w}%" for w in words), f" {' '.join(words)}%", limit],
    )
    return [_place(r) for r in rows]


def active_services(conn: sqlite3.Connection, service_date: date) -> set[str]:
    """Services running on a date: the weekly pattern, plus and minus that date's exceptions."""
    day, iso = DAYS[service_date.weekday()], service_date.isoformat()
    active = {
        r[0]
        for r in conn.execute(
            f"SELECT service_id FROM service_calendars "
            f"WHERE {day} = 1 AND start_date <= ? AND end_date >= ?",
            (iso, iso),
        )
    }
    for service_id, kind in conn.execute(
        "SELECT service_id, exception_type FROM calendar_exceptions WHERE service_date = ?", (iso,)
    ):
        if kind == 1:
            active.add(service_id)
        else:
            active.discard(service_id)
    return active


# pickup_type / drop_off_type: 1 = not allowed, 2 = must phone the agency first. Both excluded.
# The destination must have a higher stop_sequence, which is what rules out travelling backwards.
# CROSS JOIN fixes the join order in SQLite: origin departures first, then the rest of each trip.
_PAIRS = """
FROM stop_times o
CROSS JOIN trips t ON t.trip_key = o.trip_key
CROSS JOIN stop_times d ON d.trip_key = o.trip_key AND d.stop_sequence > o.stop_sequence
WHERE o.stop_key IN (SELECT stop_key FROM stops WHERE place_id = :origin)
  AND d.stop_key IN (SELECT stop_key FROM stops WHERE place_id = :destination)
  AND o.pickup_type NOT IN (1, 2) AND d.drop_off_type NOT IN (1, 2)
  AND o.departure_seconds IS NOT NULL AND d.arrival_seconds >= o.departure_seconds
"""


def find_rides(
    conn: sqlite3.Connection,
    origin: str,
    destination: str,
    window_start: datetime,
    window_end: datetime,
    *,
    step_free: bool = False,
) -> list[Ride]:
    """All direct rides departing inside the window, sorted by departure."""
    feed = conn.execute("SELECT timezone, max_departure_seconds FROM feed").fetchone()
    tz = ZoneInfo(feed["timezone"])

    rides: list[Ride] = []
    # A 1:30 AM train can belong to yesterday's service day, so start far enough back.
    days_back = feed["max_departure_seconds"] // 86400 + 1
    service_date = window_start.astimezone(tz).date() - timedelta(days=days_back)
    while service_date <= window_end.astimezone(tz).date():
        rides += _rides_on(
            conn, origin, destination, service_date, tz, window_start, window_end, step_free
        )
        service_date += timedelta(days=1)
    rides.sort(key=lambda r: (r.departure, r.arrival))
    return rides


def _rides_on(
    conn: sqlite3.Connection,
    origin: str,
    destination: str,
    service_date: date,
    tz: ZoneInfo,
    window_start: datetime,
    window_end: datetime,
    step_free: bool,
) -> list[Ride]:
    services = active_services(conn, service_date)
    if not services:
        return []
    day_start = service_day_start(service_date, tz)
    rows = conn.execute(
        f"""SELECT t.trip_key, t.trip_id, t.headsign, t.service_id,
                   x.departure_seconds AS dep, x.arrival_seconds AS arr,
                   os.stop_name AS from_stop, ds.stop_name AS to_stop,
                   r.route_type, r.short_name, r.long_name, r.color, r.text_color
            FROM (SELECT o.trip_key, o.departure_seconds, o.stop_key AS o_stop,
                         d.arrival_seconds, d.stop_key AS d_stop
                  {_PAIRS} AND o.departure_seconds BETWEEN :start AND :end) x
            JOIN trips t ON t.trip_key = x.trip_key
            JOIN routes r ON r.route_id = t.route_id
            JOIN stops os ON os.stop_key = x.o_stop
            JOIN stops ds ON ds.stop_key = x.d_stop
            WHERE NOT :step_free OR (os.step_free = 1 AND ds.step_free = 1 AND t.step_free = 1)""",
        {
            "step_free": step_free,
            "origin": origin,
            "destination": destination,
            "start": int((window_start - day_start).total_seconds()),
            "end": int((window_end - day_start).total_seconds()),
        },
    )
    by_trip: dict[int, list[sqlite3.Row]] = {}
    for row in rows:
        if row["service_id"] in services:
            by_trip.setdefault(row["trip_key"], []).append(row)

    return [
        Ride(
            trip_id=row["trip_id"],
            service_date=service_date,
            departure=(day_start + timedelta(seconds=row["dep"])).astimezone(UTC),
            arrival=(day_start + timedelta(seconds=row["arr"])).astimezone(UTC),
            from_stop=row["from_stop"],
            to_stop=row["to_stop"],
            headsign=row["headsign"],
            route=route_badge(
                row["route_type"], row["short_name"], row["long_name"],
                row["color"], row["text_color"],
            ),
        )
        for candidates in by_trip.values()
        for row in _useful_pairs(candidates)
    ]  # fmt: skip


def _useful_pairs(candidates: list[sqlite3.Row]) -> list[sqlite3.Row]:
    """A trip can call at a place twice. Keep only pairs no other pair beats.

    Walk from the latest departure to the earliest; an earlier departure is only worth keeping
    if it also arrives strictly earlier.
    """
    kept: list[sqlite3.Row] = []
    for row in sorted(candidates, key=lambda r: (-r["dep"], r["arr"])):
        if not kept or row["arr"] < kept[-1]["arr"]:
            kept.append(row)
    return kept


def direct_route_exists(conn: sqlite3.Connection, origin: str, destination: str) -> bool:
    """Does any trip on any date connect these places? Separates "not now" from "never"."""
    row = conn.execute(
        f"SELECT 1 {_PAIRS} LIMIT 1", {"origin": origin, "destination": destination}
    ).fetchone()
    return row is not None
