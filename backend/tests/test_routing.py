"""Expected times are read off the timetable in app/synthetic.py, not computed by the engine."""

import sqlite3
from datetime import date, datetime
from zoneinfo import ZoneInfo

from app.labels import search_words
from app.routing import active_services, direct_route_exists, find_rides, search_places
from app.synthetic import (
    DOCK,
    HARBOR,
    HOME,
    MAIN_FIRST,
    OAK_FIFTH,
    PARK,
    PLAZA,
    UNSERVED,
    WORK,
)

TZ = ZoneInfo("America/Chicago")


def at(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=TZ)


def rides(conn: sqlite3.Connection, a: str, b: str, start: str, end: str) -> list[tuple[str, str]]:
    return [
        (f"{r.departure.astimezone(TZ):%a %H:%M}", f"{r.arrival.astimezone(TZ):%a %H:%M}")
        for r in find_rides(conn, a, b, at(start), at(end))
    ]


def test_service_patterns_and_holiday(conn: sqlite3.Connection) -> None:
    assert active_services(conn, date(2027, 1, 4)) == {"WK"}  # Monday
    assert active_services(conn, date(2027, 1, 2)) == {"SA"}
    assert active_services(conn, date(2027, 1, 3)) == {"SU"}
    assert active_services(conn, date(2027, 1, 1)) == {"SU"}  # Friday holiday
    assert active_services(conn, date(2028, 1, 3)) == set()  # after the feed ends


def test_night_crosses_midnight_in_order(conn: sqlite3.Connection) -> None:
    assert rides(conn, WORK, HOME, "2027-01-04T23:00", "2027-01-05T02:00") == [
        ("Mon 23:10", "Mon 23:50"),
        ("Mon 23:20", "Mon 23:45"),  # the express leaves later and arrives earlier
        ("Mon 23:40", "Tue 00:20"),
        ("Tue 00:15", "Tue 00:55"),
        ("Tue 01:30", "Tue 02:10"),
    ]


def test_previous_and_current_service_days_both_contribute(conn: sqlite3.Connection) -> None:
    # 1:30 AM Tuesday is Monday's 25:30 train; 5:00 AM is Tuesday's own first train.
    found = find_rides(conn, WORK, HOME, at("2027-01-05T01:00"), at("2027-01-05T06:00"))
    assert [r.service_date for r in found] == [date(2027, 1, 4), date(2027, 1, 5)]


def test_friday_night_train_runs_on_saturday_morning(conn: sqlite3.Connection) -> None:
    assert rides(conn, WORK, HOME, "2027-01-09T01:00", "2027-01-09T03:00") == [
        ("Sat 01:30", "Sat 02:10")
    ]


def test_window_edges_are_inclusive(conn: sqlite3.Connection) -> None:
    assert rides(conn, WORK, HOME, "2027-01-04T22:30", "2027-01-04T22:30") == [
        ("Mon 22:30", "Mon 23:10")
    ]


def test_never_travels_backwards(conn: sqlite3.Connection) -> None:
    assert not direct_route_exists(conn, HOME, PLAZA)
    assert rides(conn, HOME, WORK, "2027-01-04T20:00", "2027-01-05T03:00") == [
        ("Mon 22:45", "Mon 23:25")
    ]


def test_trip_calling_twice_at_origin(conn: sqlite3.Connection) -> None:
    # To the park, boarding at the second call (22:20) beats sitting on the loop from 22:00.
    assert rides(conn, MAIN_FIRST, PARK, "2027-01-04T21:00", "2027-01-04T23:00") == [
        ("Mon 22:20", "Mon 22:30")
    ]
    # To Oak & 5th only the first call is before the destination.
    assert rides(conn, MAIN_FIRST, OAK_FIFTH, "2027-01-04T21:00", "2027-01-04T23:00") == [
        ("Mon 22:00", "Mon 22:10")
    ]


def test_prohibited_pickup_and_drop_off(conn: sqlite3.Connection) -> None:
    assert not direct_route_exists(conn, HARBOR, DOCK)
    assert not direct_route_exists(conn, PARK, OAK_FIFTH)
    assert direct_route_exists(conn, PARK, DOCK)


def test_no_direct_route(conn: sqlite3.Connection) -> None:
    assert not direct_route_exists(conn, WORK, DOCK)


def test_clock_change_keeps_departures_at_the_published_time(conn: sqlite3.Connection) -> None:
    # Sunday 14 March 2027: clocks jump at 2 AM, the 21:00 train still leaves at 9 PM.
    assert rides(conn, WORK, HOME, "2027-03-14T20:00", "2027-03-14T22:00") == [
        ("Sun 21:00", "Sun 21:40")
    ]


def test_search(conn: sqlite3.Connection) -> None:
    assert [p.place_id for p in search_places(conn, "riv work")] == [WORK]
    assert [p.place_id for p in search_places(conn, "5TH")] == [OAK_FIFTH]
    assert search_places(conn, "quiet") == []  # nothing stops there
    assert conn.execute("SELECT 1 FROM places WHERE place_id = ?", (UNSERVED,)).fetchone()
    assert search_places(conn, "%") == []


def test_search_ignores_apostrophes() -> None:
    assert search_words("O'Hare") == search_words("ohare") == " ohare"
