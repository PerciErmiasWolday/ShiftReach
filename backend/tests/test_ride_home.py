import sqlite3
from dataclasses import replace
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from app.errors import AppError
from app.ride_home import MAX_DELAY, Analysis, Evening, Limits, _scenario, analyze
from app.routing import Ride
from app.synthetic import DOCK, HOME, WORK

TZ = ZoneInfo("America/Chicago")
# No closing or walking, so times line up with the timetable.
PLAIN = Limits(0, 0, 0, 0, max_wait_minutes=45, max_commute_minutes=120)
MONDAY = date(2027, 1, 4)


def ask(
    conn: sqlite3.Connection, day: date, end: str, limits: Limits = PLAIN, to: str = HOME
) -> Analysis:
    return analyze(conn, WORK, to, day, time.fromisoformat(end), limits)


def departs(a: Analysis, index: int | None) -> str:
    assert index is not None
    return f"{a.rides[index].departure.astimezone(TZ):%H:%M}"


def test_picks_first_home_not_first_to_leave(conn: sqlite3.Connection) -> None:
    a = ask(conn, MONDAY, "23:05")
    assert departs(a, a.scenarios[0].best) == "23:20"
    assert len(a.scenarios[0].options) == 3  # 23:10, 23:20, 23:40


def test_exact_boarding_time_and_one_minute_late(conn: sqlite3.Connection) -> None:
    a = ask(conn, date(2027, 1, 2), "23:00")  # Saturday's last train is 23:00
    assert (a.status, a.max_delay_minutes) == ("LIMITED_OPTIONS", 0)
    late = ask(conn, date(2027, 1, 2), "23:01")
    assert late.status == "NO_RETURN_OPTION"
    assert late.problem and late.problem.missed
    assert f"{late.problem.missed.departure.astimezone(TZ):%H:%M}" == "23:00"


def test_closing_walking_and_buffer_all_count(conn: sqlite3.Connection) -> None:
    limits = replace(PLAIN, closing_minutes=10, walk_to_stop_minutes=8, boarding_buffer_minutes=2)
    # 22:40 + 10 + 8 + 2 = 23:00 exactly.
    assert ask(conn, date(2027, 1, 2), "22:40", limits).max_delay_minutes == 0
    assert ask(conn, date(2027, 1, 2), "22:41", limits).max_delay_minutes is None


def test_maximum_delay_and_last_ride(conn: sqlite3.Connection) -> None:
    # From 23:00 every wait is under 45 min until 00:15 has gone; then 01:30 is 74 min away.
    a = ask(conn, MONDAY, "23:00")
    assert (a.status, a.max_delay_minutes, departs(a, a.last_ride)) == ("FEASIBLE", 75, "00:15")
    assert a.problem and a.problem.code == "MAXIMUM_WAIT_EXCEEDED"


def test_staying_later_can_make_it_work_again(conn: sqlite3.Connection) -> None:
    # The 01:30 train is within a 45 min wait again from 00:45, i.e. 105 min after 23:00.
    assert ask(conn, MONDAY, "23:00").resumes_at_delay == 105


def test_no_more_service(conn: sqlite3.Connection) -> None:
    limits = replace(PLAIN, max_wait_minutes=180)
    a = ask(conn, date(2027, 1, 3), "20:50", limits)  # Sunday: one train, 21:00
    assert a.max_delay_minutes == 10
    assert a.problem and a.problem.next is not None  # Monday 05:00, far beyond the wait limit
    assert a.problem.code == "MAXIMUM_WAIT_EXCEEDED"


def test_commute_limit_is_named(conn: sqlite3.Connection) -> None:
    a = ask(conn, date(2027, 1, 2), "22:55", replace(PLAIN, max_commute_minutes=30))
    assert a.status == "NO_RETURN_OPTION"
    assert a.problem and a.problem.code == "MAXIMUM_COMMUTE_EXCEEDED"


def test_shift_ending_after_midnight(conn: sqlite3.Connection) -> None:
    a = ask(conn, date(2027, 1, 5), "01:00")
    assert (departs(a, a.scenarios[0].best), a.max_delay_minutes) == ("01:30", 30)


def test_holiday_uses_sunday_service(conn: sqlite3.Connection) -> None:
    assert ask(conn, date(2027, 1, 1), "22:00").status == "NO_RETURN_OPTION"
    assert ask(conn, date(2027, 1, 8), "22:00").status == "FEASIBLE"


def test_never_and_not_now_are_different(conn: sqlite3.Connection) -> None:
    assert ask(conn, MONDAY, "23:00", to=DOCK).status == "UNSUPPORTED_ROUTING"
    assert ask(conn, date(2028, 1, 5), "23:00").status == "OUTSIDE_DATA_COVERAGE"


def test_same_place_rejected(conn: sqlite3.Connection) -> None:
    with pytest.raises(AppError, match="same stop"):
        ask(conn, MONDAY, "23:00", to=WORK)


START = datetime(2027, 1, 4, 23, tzinfo=TZ)
BADGE = {"label": "", "name": "", "mode": "bus", "color": "", "text_color": ""}


@given(
    trips=st.lists(st.tuples(st.integers(-60, 400), st.integers(1, 120)), max_size=12),
    limits=st.builds(
        Limits,
        *[st.integers(0, 20)] * 4,
        st.integers(1, 90),
        st.integers(5, 150),
    ),
    delay=st.integers(0, MAX_DELAY),
)
@settings(max_examples=300)
def test_every_option_obeys_the_rules(
    trips: list[tuple[int, int]], limits: Limits, delay: int
) -> None:
    rides = [
        Ride("t", START.date(), START + timedelta(minutes=d), START + timedelta(minutes=d + n),
             "", "", "", BADGE)
        for d, n in trips
    ]  # fmt: skip
    evening = Evening(START + timedelta(minutes=limits.closing_minutes), limits)
    scenario = _scenario(evening, rides, delay)
    # Plain minutes, worked out separately from the engine's datetime arithmetic.
    leave = limits.closing_minutes + delay
    stop = leave + limits.walk_to_stop_minutes
    expected = [
        i
        for i, (d, n) in enumerate(trips)
        if stop + limits.boarding_buffer_minutes <= d <= stop + limits.max_wait_minutes
        and d + n + limits.walk_home_minutes - leave <= limits.max_commute_minutes
    ]
    assert scenario.options == expected
    if expected:
        assert scenario.best is not None
        assert sum(trips[scenario.best]) == min(sum(trips[i]) for i in expected)
