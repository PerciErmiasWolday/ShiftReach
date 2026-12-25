"""Searches with changes. Times come from the timetable at the top of app/synthetic.py."""

import sqlite3
import zipfile
from array import array
from collections import defaultdict
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from app.db import open_schedule
from app.ingest import import_feed
from app.journeys import Journey, Router, _walk_at_once
from app.raptor import Layer, Line, Lines, search
from app.routing import find_rides, get_place
from app.synthetic import DOCK, HARBOR, HILLTOP, HOME, PARK, UNSERVED, WORK, write_feed
from app.timetable import mirror, without_overtaking

CHICAGO = ZoneInfo("America/Chicago")


def at(clock: str, day: int = 4) -> datetime:
    """A time on Monday 4 January 2027, or another day that month."""
    return datetime(2027, 1, day, int(clock[:2]), int(clock[3:]), tzinfo=CHICAGO)


def times(journeys: list[Journey]) -> list[tuple[str, str, int]]:
    return [
        (f"{j.departure.astimezone(CHICAGO):%H:%M}", f"{j.arrival.astimezone(CHICAGO):%H:%M}",
         j.rides)
        for j in journeys
    ]  # fmt: skip


def test_train_to_bus(conn: sqlite3.Connection) -> None:
    (journey,) = Router(conn).depart_after(WORK, HILLTOP, at("22:10"))
    assert times([journey]) == [("22:30", "23:10", 2)]
    train, bus = journey.legs
    assert (train.route or {})["mode"] == "train" and (bus.route or {})["label"] == "30"
    assert (train.to_stop, bus.from_stop) == ("Loop Plaza", "Loop Plaza")


def test_change_with_exactly_enough_time_and_one_minute_too_few(conn: sqlite3.Connection) -> None:
    router = Router(conn)
    assert times(router.depart_after(WORK, HILLTOP, at("23:00"))) == [("23:10", "23:47", 2)]
    # The 23:40 train reaches the plaza at 24:00. The bus leaves at 24:01, inside the margin.
    assert router.depart_after(WORK, HILLTOP, at("23:15")) == []


def test_no_transfers_allowed(conn: sqlite3.Connection) -> None:
    assert Router(conn, max_transfers=0).depart_after(WORK, HILLTOP, at("22:10")) == []


def test_arrive_by_leaves_as_late_as_possible(conn: sqlite3.Connection) -> None:
    router = Router(conn)
    assert times(router.arrive_by(WORK, HILLTOP, at("23:47"))) == [("23:10", "23:47", 2)]
    assert times(router.arrive_by(WORK, HILLTOP, at("23:46"))) == [("22:30", "23:10", 2)]


def test_earliest_arrival_is_not_the_earliest_departure(conn: sqlite3.Connection) -> None:
    # The 23:20 express beats the 23:10 train. Asked at 23:05, leave at 23:20.
    assert times(Router(conn).depart_after(WORK, HOME, at("23:05"))) == [("23:20", "23:45", 1)]


def test_after_midnight_uses_the_previous_service_day(conn: sqlite3.Connection) -> None:
    # Tuesday 1:00 AM: Monday's 25:30 train.
    assert times(Router(conn).depart_after(WORK, HOME, at("01:00", 5))) == [("01:30", "02:10", 1)]


def test_holiday_and_unserved_stop(conn: sqlite3.Connection) -> None:
    router = Router(conn)
    # 1 January runs Sunday service: only the 21:00 train, and no route 30.
    assert router.depart_after(WORK, HILLTOP, at("20:00", 1)) == []
    assert times(router.depart_after(WORK, HOME, at("20:00", 1))) == [("21:00", "21:40", 1)]
    assert router.depart_after(WORK, UNSERVED, at("20:00")) == []


def test_every_journey_in_an_evening(conn: sqlite3.Connection) -> None:
    found = Router(conn).every_journey(
        WORK, HILLTOP, at("21:00"), at("23:30"), timedelta(hours=12)
    )  # fmt: skip
    # The 22:00 train is not worth taking: it reaches the same bus as the 22:30.
    assert times(found) == [("22:30", "23:10", 2), ("23:10", "23:47", 2)]


@pytest.mark.parametrize(("rule", "possible"), [("0,", True), ("3,", False), ("2,900", False)])
def test_agency_transfer_rules(tmp_path: Path, rule: str, possible: bool) -> None:
    """Train to the plaza, then a walk to a bus at a stop 150 m away."""
    write_feed(
        tmp_path / "feed.zip",
        {
            "stops.txt": """stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station
A,Start,41.90,-87.60,0,
B,Middle one,41.95,-87.60,0,
C,Middle two,41.95135,-87.60,0,
D,Finish,41.99,-87.60,0,
""",
            "trips.txt": "route_id,service_id,trip_id,trip_headsign\nR1,WK,1,X\n30,WK,2,Y\n",
            "stop_times.txt": """trip_id,arrival_time,departure_time,stop_id,stop_sequence
1,10:00:00,10:00:00,A,1
1,10:20:00,10:20:00,B,2
2,10:30:00,10:30:00,C,1
2,10:40:00,10:40:00,D,2
""",
            "transfers.txt": "from_stop_id,to_stop_id,transfer_type,min_transfer_time\n"
            f"B,C,{rule}\n",
        },
    )
    import_feed(tmp_path / "feed.zip", "test", synthetic=True, target=tmp_path / "db")
    connection = open_schedule(tmp_path / "db")
    found = Router(connection).depart_after("stop:A", "stop:D", at("09:55"))
    connection.close()
    assert bool(found) == possible
    if found:
        assert [leg.route is None for leg in found[0].legs] == [False, True, False]


# ---- step-free


def test_a_bus_with_steps_is_not_a_step_free_connection(conn: sqlite3.Connection) -> None:
    # The 23:10 train meets the 23:32 bus, which has steps. The next bus leaves at 24:01.
    assert times(Router(conn).depart_after(WORK, HILLTOP, at("23:05"))) == [("23:10", "23:47", 2)]
    found = Router(conn, step_free=True).depart_after(WORK, HILLTOP, at("23:05"))
    assert times(found) == [("23:10", "00:16", 2)]


@pytest.mark.parametrize("stop", [HARBOR, DOCK])
def test_stops_with_steps_or_no_information_are_not_used(
    conn: sqlite3.Connection, stop: str
) -> None:
    ends = (HARBOR, PARK) if stop == HARBOR else (PARK, DOCK)
    window = (at("21:00"), at("23:00"))
    assert Router(conn, step_free=True).depart_after(*ends, window[0]) == []
    assert find_rides(conn, *ends, *window, step_free=True) == []
    assert find_rides(conn, PARK, DOCK, *window)  # it exists, for those who can use steps


def test_what_each_place_says_about_access(tmp_path: Path) -> None:
    write_feed(tmp_path / "feed.zip")
    with zipfile.ZipFile(tmp_path / "feed.zip") as archive:
        stops = archive.read("stops.txt").decode()
    # One of the two platforms at Riverside Works has only stairs.
    stops = stops.replace("41.8801,-87.6301,0,W,", "41.8801,-87.6301,0,W,2")
    write_feed(tmp_path / "feed.zip", {"stops.txt": stops})
    target = tmp_path / "s.sqlite3"
    import_feed(tmp_path / "feed.zip", "test", synthetic=True, target=target)
    with closing(open_schedule(target)) as conn:
        said = {p: get_place(conn, p).step_free for p in (WORK, HOME, HARBOR, DOCK)}
        assert said == {WORK: "partly", HOME: "yes", HARBOR: "no", DOCK: "unknown"}
        # The outbound platform is still fine, so the trip is too.
        assert Router(conn, step_free=True).depart_after(WORK, HOME, at("22:10"))


# ---- against brute force

STOPS = 6
MARGIN = 2


@st.composite
def networks(draw: st.DrawFn) -> dict[str, Any]:
    trips = []
    for _ in range(draw(st.integers(1, 9))):
        stops = draw(st.lists(st.integers(0, STOPS - 1), min_size=2, max_size=4))
        clock, calls = draw(st.integers(0, 25)), []
        for stop in stops:
            arrive = clock
            clock += draw(st.integers(0, 2))
            calls.append((stop, arrive, clock, draw(st.booleans()) or stop % 2 == 0))
            clock += draw(st.integers(1, 8))
        trips.append(calls)
    walks = draw(
        st.dictionaries(
            st.tuples(st.integers(0, STOPS - 1), st.integers(0, STOPS - 1)).filter(
                lambda p: p[0] != p[1]
            ),
            st.integers(1, 6), max_size=4,
        )
    )  # fmt: skip
    return {"trips": trips, "walks": walks}


def build(
    network: dict[str, Any], accessible: list[bool] | None = None
) -> tuple[Lines, dict[int, list[tuple[int, int]]]]:
    patterns: dict[Any, list[Any]] = defaultdict(list)
    for number, calls in enumerate(network["trips"]):
        key = tuple((stop, allowed) for stop, _, _, allowed in calls)
        patterns[key, accessible is None or accessible[number]].append(
            (number, [c[1] for c in calls], [c[2] for c in calls])
        )
    lines = []
    for (key, step_free), trips in patterns.items():
        trips.sort(key=lambda t: (t[2][0], t[2][-1]))
        for group in without_overtaking(trips):
            chosen = [trips[i] for i in group]
            lines.append(
                Line(
                    len(lines), [s for s, _ in key], [a for _, a in key], [a for _, a in key],
                    [array("i", c) for c in zip(*(t[1] for t in chosen), strict=True)],
                    [array("i", c) for c in zip(*(t[2] for t in chosen), strict=True)],
                    [t[0] for t in chosen], step_free,
                )
            )  # fmt: skip
    walks: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for (a, b), seconds in network["walks"].items():
        walks[a].append((b, seconds))
    return index(lines), walks


@settings(max_examples=400, deadline=None)
@given(networks(), st.integers(0, 15), st.sets(st.integers(1, STOPS - 1), max_size=3), st.data())
def test_step_free_search_is_a_search_without_what_has_steps(
    network: dict[str, Any], start: int, stairs: set[int], data: st.DataObject
) -> None:
    accessible = [data.draw(st.booleans()) for _ in network["trips"]]
    lines, walks = build(network, accessible)
    allowed = {
        "trips": [
            [(s, a, d, ok and s not in stairs) for s, a, d, ok in calls]
            for calls, fine in zip(network["trips"], accessible, strict=True)
            if fine
        ],
        "walks": {k: v for k, v in network["walks"].items() if not stairs & set(k)},
    }
    expected = brute_force(allowed, start, 3)
    for target in set(range(1, STOPS)) - stairs:
        found = run(lines, walks, 0, target, start, stairs)
        best = min(expected[rides].get(target, 999) for rides in (0, 1, 2, 3))
        assert min(found.values(), default=999) == best


def index(lines: list[Line]) -> Lines:
    at_stop: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for i, line in enumerate(lines):
        for position, stop in enumerate(line.stops):
            at_stop[stop].append((i, position))
    return Lines(lines, at_stop)


def brute_force(network: dict[str, Any], start: int, rides: int) -> dict[int, dict[int, int]]:
    """Try every trip from every place, ride by ride. Slow and hard to get wrong.

    Returns, for each number of rides up to `rides`, the earliest arrival at every stop.
    """

    def with_walks(times: dict[int, int]) -> dict[int, int]:
        result = dict(times)
        for (a, b), seconds in network["walks"].items():
            if a in times:
                result[b] = min(result.get(b, 999), times[a] + seconds)
        return result

    here = with_walks({0: start})
    answers = {0: here}
    for ride in range(1, rides + 1):
        rode: dict[int, int] = {}
        for calls in network["trips"]:
            for i, (a, _, leaves, may_board) in enumerate(calls):
                margin = MARGIN if ride > 1 else 0
                if may_board and a in here and here[a] + margin <= leaves:
                    for b, arrives, _, may_alight in calls[i + 1 :]:
                        if may_alight:
                            rode[b] = min(rode.get(b, 999), arrives)
        after = with_walks(rode)
        answers[ride] = after
        here = {s: min(here.get(s, 999), after.get(s, 999)) for s in here | after}
    return answers


def run(
    lines: Lines, walks: Any, source: int, target: int, time: int, barred: set[int] | None = None
) -> dict[int, int]:
    found = search(
        [Layer(lines, 0)], walks, {source: time}, {target},
        max_rides=3, change_seconds=MARGIN, latest=500, barred=barred,
    )  # fmt: skip
    return {f.rides: f.arrives for f in found}


@settings(max_examples=400, deadline=None)
@given(networks(), st.integers(0, 15))
def test_matches_brute_force(network: dict[str, Any], start: int) -> None:
    lines, walks = build(network)
    expected = brute_force(network, start, 3)
    for target in range(1, STOPS):
        found = run(lines, walks, 0, target, start)
        best = 999
        for rides in (0, 1, 2, 3):
            best = min(best, expected[rides].get(target, 999))
            assert min((t for r, t in found.items() if r <= rides), default=999) == best


@settings(max_examples=300, deadline=None)
@given(networks(), st.integers(10, 60))
def test_backwards_search_finds_the_last_moment_to_leave(
    network: dict[str, Any], deadline: int
) -> None:
    """Leaving then works, and leaving any later does not. Checked by brute force."""
    target = STOPS - 1
    lines, _ = build(network)
    walks_back: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for (a, b), seconds in network["walks"].items():
        walks_back[b].append((a, seconds))
    mirrored = index([mirror(line) for line in lines.lines])
    found = run(mirrored, walks_back, target, 0, -deadline)

    def works(start: int) -> bool:
        return any(a.get(target, 999) <= deadline for a in brute_force(network, start, 3).values())

    last = max((t for t in range(-20, 61) if works(t)), default=None)
    assert (-min(found.values()) if found else None) == last


def test_a_walk_between_vehicles_starts_on_getting_off() -> None:
    late = [(1, 10, 11, 0, 600), (None, 11, 12, 900, 1000), (2, 12, 13, 1000, 2000)]
    assert _walk_at_once(late) == [late[0], (None, 11, 12, 600, 700), late[2]]
