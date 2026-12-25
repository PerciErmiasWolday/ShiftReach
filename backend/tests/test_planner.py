"""Schedule, conflict and pay rules. Expected values are worked out by hand in the comments."""

from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from hypothesis import given, settings
from hypothesis import strategies as st

from app import db
from app.main import app
from app.planner.travel import Trip
from app.synthetic import HILLTOP, HOME, WORK

client = TestClient(app)
MONDAY = date(2027, 1, 4)


def day(offset: int) -> str:
    return (MONDAY + timedelta(days=offset)).isoformat()


def job(id_: str, rate: str | None, **role: Any) -> dict[str, Any]:
    rates = [] if rate is None else [{"hourly": rate}]
    return {
        "id": id_, "name": id_.title(), "color": "sky",
        "roles": [{"id": "main", "name": "Main", "rates": rates, **role}],
    }  # fmt: skip


def shift(employer: str, offset: int, start: str, end: str, **more: Any) -> dict[str, Any]:
    return {
        "id": more.pop("id", f"{employer}-{offset}-{start}"), "kind": "shift",
        "employer_id": employer, "role_id": more.pop("role_id", "main"), "date": day(offset),
        "start": start, "end": end, **more,
    }  # fmt: skip


def event(kind: str, offset: int, start: str, end: str, **more: Any) -> dict[str, Any]:
    return {
        "id": f"{kind}-{offset}-{start}", "kind": kind, "title": kind.title(),
        "date": day(offset), "start": start, "end": end, **more,
    }  # fmt: skip


def analyze(
    commitments: list[dict[str, Any]],
    employers: list[dict[str, Any]] | None = None,
    start: str | None = None,
    days: int = 7,
    **plan: Any,
) -> dict[str, Any]:
    body = {
        "start": start or day(0),
        "days": days,
        "plan": {
            "commitments": commitments,
            "employers": employers if employers is not None else [job("a", "20"), job("b", "10")],
            **plan,
        },
    }
    reply = client.post("/api/v1/schedule/analyze", json=body)
    assert reply.status_code == 200, reply.text
    result: dict[str, Any] = reply.json()
    return result


def types(result: dict[str, Any]) -> list[str]:
    return [c["type"] for c in result["conflicts"]]


PLACES = [{"id": p, "name": p.title()} for p in ("home", "gym", "library", "campus")]


def between(minutes: int, a: str = "gym", b: str = "library") -> dict[str, Any]:
    return {
        "locations": PLACES,
        "travel_times": [{"from_id": a, "to_id": b, "minutes": minutes}],
    }


# ---- pay


def test_four_jobs_add_up() -> None:
    """The worked example from the product brief: 32 hours, $672.50."""
    result = analyze(
        [
            shift("internship", 0, "09:00", "15:00"), shift("internship", 2, "09:00", "15:00"),
            shift("recreation", 1, "17:00", "21:30"), shift("recreation", 3, "17:00", "21:30"),
            shift("library", 4, "10:00", "16:00"),
            shift("bookstore", 5, "10:00", "15:00"),
        ],
        [job("internship", "28.00"), job("recreation", "17.50"),
         job("library", "16.50"), job("bookstore", "16.00")],
    )  # fmt: skip
    pay = result["earnings"]
    assert pay["confirmed"] == {"minutes": 32 * 60, "gross": "672.50"}
    assert {e["employer_id"]: e["confirmed"]["gross"] for e in pay["by_employer"]} == {
        "internship": "336.00", "recreation": "157.50", "library": "99.00", "bookstore": "80.00",
    }  # fmt: skip
    assert [d["gross"] for d in pay["by_day"]] == [
        "168.00", "78.75", "168.00", "78.75", "99.00", "80.00", "0.00",
    ]  # fmt: skip


def test_unpaid_break_override_and_rounding() -> None:
    # 8h10 less a 30 min break is 460 min. 460/60 x $17.35 = $133.0166…, so $133.02.
    # The role's usual 15 min break is replaced by the shift's own 30.
    result = analyze(
        [shift("a", 0, "09:00", "17:10", break_minutes=30, hourly_override="17.35")],
        [job("a", "20", break_minutes=15)],
    )
    assert result["earnings"]["confirmed"] == {"minutes": 460, "gross": "133.02"}


def test_night_shift_is_split_at_midnight_across_weeks() -> None:
    # Sunday 22:00 to Monday 03:00 at $20: 2 h in the first week, 3 h in the next.
    # The 30 min break comes out of the longer Monday part.
    night = [shift("a", 6, "22:00", "03:00", break_minutes=30)]
    first, second = analyze(night), analyze(night, start=day(7))
    assert first["earnings"]["confirmed"] == {"minutes": 120, "gross": "40.00"}
    assert second["earnings"]["confirmed"] == {"minutes": 150, "gross": "50.00"}
    assert first["items"][0]["gross"] == "90.00"


def test_split_shift_rounds_once() -> None:
    # 23:50 to 00:10 at $10.01: 10 min each side is $1.668…, and the whole is $3.3366…, so $3.34.
    # Rounding each side alone would also give 1.67 + 1.67, but here the sum is guaranteed.
    result = analyze([shift("a", 0, "23:50", "00:10", hourly_override="10.01")])
    parts = [Decimal(d["gross"]) for d in result["earnings"]["by_day"][:2]]
    assert sum(parts) == Decimal("3.34") == Decimal(result["items"][0]["gross"])


def test_a_new_rate_leaves_earlier_shifts_alone() -> None:
    employer = job("a", "17")
    employer["roles"][0]["rates"].append({"hourly": "20", "effective_from": day(2)})
    result = analyze([shift("a", d, "09:00", "10:00") for d in (1, 2)], [employer])
    assert [d["gross"] for d in result["earnings"]["by_day"][1:3]] == ["17.00", "20.00"]


def test_two_roles_at_one_employer() -> None:
    employer = job("a", "17")
    employer["roles"].append({"id": "lead", "name": "Lead", "rates": [{"hourly": "23"}]})
    result = analyze(
        [shift("a", 0, "09:00", "10:00"), shift("a", 0, "10:00", "11:00", role_id="lead")],
        [employer],
    )
    assert result["earnings"]["confirmed"]["gross"] == "40.00"
    assert result["conflicts"] == []


def test_missing_rate_is_flagged_not_zero() -> None:
    result = analyze([shift("a", 0, "09:00", "12:00")], [job("a", None)])
    assert result["items"][0]["gross"] is None
    assert result["earnings"]["shifts_without_rate"] == 1
    assert result["earnings"]["confirmed"]["minutes"] == 180


@pytest.mark.parametrize(("night", "hours"), [(date(2027, 3, 13), 7), (date(2027, 11, 6), 9)])
def test_night_shift_when_the_clocks_change(night: date, hours: int) -> None:
    # 22:00 to 06:00 looks like 8 hours. In March one is skipped; in November one repeats.
    body = shift("a", 0, "22:00", "06:00") | {"date": night.isoformat()}
    result = analyze([body], start=night.isoformat())
    assert result["earnings"]["confirmed"]["minutes"] == hours * 60


def test_optional_shifts_stay_out_of_confirmed_pay() -> None:
    result = analyze(
        [
            shift("a", 0, "09:00", "12:00"),
            shift("b", 1, "09:00", "12:00", status="optional"),
            shift("b", 0, "10:00", "12:00", status="requested"),  # clashes with the first
        ]
    )
    pay = result["earnings"]
    assert pay["confirmed"]["gross"] == "60.00"
    assert pay["optional"]["gross"] == "30.00"
    assert pay["optional_that_do_not_fit"] == 1
    # An optional shift does not put confirmed pay at risk.
    assert pay["clashing"]["gross"] == "0.00"


# ---- repeating


def test_weekly_class_repeats_until_its_last_day_with_one_skipped() -> None:
    lecture = event("class", 0, "09:00", "10:00", skip_dates=[day(2)],
                    repeat={"weekdays": [0, 2], "until": day(9)})  # fmt: skip
    dates = [i["date"] for i in analyze([lecture], days=21)["items"]]
    assert dates == [day(0), day(7), day(9)]


def test_repeating_class_keeps_its_clock_time_when_the_clocks_change() -> None:
    lecture = event("class", 0, "09:00", "10:00", repeat={"weekdays": [0]})
    items = analyze([lecture], start="2027-03-08", days=14)["items"]
    assert [i["start"][11:16] for i in items] == ["15:00", "14:00"]  # UTC-6, then UTC-5
    assert [i["parts"][0]["start_minute"] for i in items] == [540, 540]


# ---- conflicts


def test_overlap() -> None:
    result = analyze([shift("a", 0, "09:00", "14:00"), shift("b", 0, "13:00", "17:00")])
    (conflict,) = result["conflicts"]
    assert (conflict["type"], conflict["deficit_minutes"]) == ("OVERLAP", 60)
    # Both are confirmed, so all of that pay is in doubt: 5 x 20 + 4 x 10.
    assert result["earnings"]["clashing"]["gross"] == "140.00"


def test_back_to_back_is_not_an_overlap() -> None:
    assert analyze([shift("a", 0, "09:00", "12:00"), shift("b", 0, "12:00", "15:00")])[
        "conflicts"
    ] == []  # fmt: skip


def test_overlap_from_the_night_before_the_week() -> None:
    result = analyze([shift("a", -1, "20:00", "02:00"), shift("b", 0, "01:00", "04:00")])
    assert types(result) == ["OVERLAP"]


def test_optional_shift_against_a_protected_class() -> None:
    result = analyze(
        [event("class", 0, "09:00", "11:00", protected=True),
         shift("a", 0, "10:00", "14:00", status="optional")]
    )  # fmt: skip
    assert types(result) == ["PROTECTED_OVERLAP"]
    assert result["conflicts"][0]["suggestions"] == ["Turn down the optional A shift."]


def test_travel_is_five_minutes_short() -> None:
    """From the brief: 10 closing + 45 travel + 10 preparation = 65, with 60 available."""
    result = analyze(
        [shift("a", 0, "09:00", "15:00", location_id="gym"),
         shift("b", 0, "16:00", "20:00", location_id="library")],
        [job("a", "20", closing_minutes=10), job("b", "10", preparation_minutes=10)],
        **between(45),
    )  # fmt: skip
    (conflict,) = result["conflicts"]
    assert conflict["type"] == "INSUFFICIENT_TRAVEL_TIME"
    assert (conflict["available_minutes"], conflict["required_minutes"]) == (60, 65)
    assert conflict["deficit_minutes"] == 5
    assert "5 min short" in conflict["summary"]


@pytest.mark.parametrize(
    ("minutes", "expected"),
    [(50, []), (51, ["LIMITED_BUFFER"]), (60, ["LIMITED_BUFFER"]),
     (61, ["INSUFFICIENT_TRAVEL_TIME"])],
)  # fmt: skip
def test_travel_boundaries(minutes: int, expected: list[str]) -> None:
    # 60 minutes free, and the user wants 10 to spare. The estimate is given in reverse.
    result = analyze(
        [shift("a", 0, "09:00", "12:00", location_id="gym"),
         event("class", 0, "13:00", "14:00", location_id="library")],
        **between(minutes, "library", "gym"),
    )  # fmt: skip
    assert types(result) == expected


def test_unknown_travel_is_asked_about_not_guessed() -> None:
    result = analyze(
        [shift("a", 0, "09:00", "12:00", location_id="gym"),
         shift("b", 0, "13:00", "15:00", location_id="library")],
        locations=PLACES,
    )  # fmt: skip
    (conflict,) = result["conflicts"]
    assert (conflict["type"], conflict["severity"]) == ("UNKNOWN_TRAVEL", "unknown")
    assert conflict["required_minutes"] is None
    assert result["earnings"]["clashing"]["gross"] == "0.00"


def test_same_place_needs_no_travel_but_still_needs_closing() -> None:
    def run(start: str) -> list[str]:
        return types(
            analyze(
                [shift("a", 0, "09:00", "12:00", location_id="gym"),
                 shift("b", 0, start, "15:00", location_id="gym")],
                [job("a", "20", closing_minutes=10), job("b", "10")],
                locations=PLACES,
            )
        )  # fmt: skip

    assert run("12:10") == []
    assert run("12:09") == ["INSUFFICIENT_TRAVEL_TIME"]


def test_optional_shift_does_not_hide_the_trip_around_it() -> None:
    # gym until 12:00, library from 13:00, 90 min apart. An optional shift at the gym sits between.
    result = analyze(
        [shift("a", 0, "09:00", "12:00", location_id="gym"),
         shift("a", 0, "12:10", "12:30", location_id="gym", status="optional", id="extra"),
         shift("b", 0, "13:00", "15:00", location_id="library")],
        **between(90),
    )  # fmt: skip
    pairs = {tuple(k.rsplit(":", 1)[0] for k in c["keys"]) for c in result["conflicts"]}
    assert pairs == {("a-0-09:00", "b-0-13:00"), ("extra", "b-0-13:00")}


def test_online_class_between_two_places() -> None:
    # 12:00 to 16:00 looks like 4 hours, but an online class from 13:00 to 15:00 leaves two
    # gaps of 60 minutes. A 70-minute trip fits neither.
    def run(minutes: int) -> list[str]:
        return types(
            analyze(
                [shift("a", 0, "09:00", "12:00", location_id="gym"),
                 event("class", 0, "13:00", "15:00", online=True),
                 shift("b", 0, "16:00", "18:00", location_id="library")],
                **between(minutes),
            )
        )  # fmt: skip

    assert run(70) == ["INSUFFICIENT_TRAVEL_TIME"]
    assert run(45) == []


def test_journeys_go_from_home_through_the_day_and_back() -> None:
    result = analyze(
        [shift("a", 0, "09:00", "12:00", location_id="gym"),
         shift("b", 0, "14:00", "16:00", location_id="library"),
         shift("a", 1, "09:00", "12:00", location_id="gym")],
        locations=PLACES,
        travel_times=[
            {"from_id": "home", "to_id": "gym", "minutes": 20},
            {"from_id": "gym", "to_id": "library", "minutes": 30},
            {"from_id": "library", "to_id": "home", "minutes": 40},
        ],
        settings={"home_location_id": "home"},
    )  # fmt: skip
    trips = [
        (j["from_location"], j["to_location"], j["leave_by"][11:16], (j["arrive"] or "")[11:16])
        for j in result["journeys"]
    ]
    # Chicago is UTC-6. No trip home between the two Monday shifts, but one overnight.
    assert sorted(trips) == sorted([
        ("home", "gym", "14:40", "15:00"), ("gym", "library", "19:30", "20:00"),
        ("library", "home", "22:00", "22:40"),
        ("home", "gym", "14:40", "15:00"), ("gym", "home", "18:00", "18:20"),
    ])  # fmt: skip


# ---- input


@pytest.mark.parametrize(
    "bad",
    [
        shift("nobody", 0, "09:00", "10:00"),
        shift("a", 0, "09:00", "09:00"),
        shift("a", 0, "09:00", "10:00", location_id="nowhere"),
        shift("a", 0, "09:00", "10:00", hourly_override="-1"),
    ],
)
def test_bad_plans_are_refused_without_echoing_them(bad: dict[str, Any]) -> None:
    body = {"start": day(0), "plan": {"employers": [job("a", "20")], "commitments": [bad]}}
    reply = client.post("/api/v1/schedule/analyze", json=body)
    assert reply.status_code == 422
    assert "nobody" not in reply.text and "nowhere" not in reply.text


# ---- properties

CLOCK = st.integers(0, 95).map(lambda q: f"{q // 4:02d}:{q % 4 * 15:02d}")
SHIFTS = st.lists(
    st.tuples(
        st.sampled_from("ab"), st.integers(-1, 7), CLOCK, CLOCK,
        st.sampled_from(["confirmed", "optional"]), st.integers(0, 60),
    ).filter(lambda s: s[2] != s[3]),
    max_size=8,
)  # fmt: skip


def build(raw: list[tuple[str, int, str, str, str, int]]) -> list[dict[str, Any]]:
    return [
        shift(e, d, start, end, id=str(i), status=status, break_minutes=rest)
        for i, (e, d, start, end, status, rest) in enumerate(raw)
    ]


@settings(max_examples=60, deadline=None)
@given(SHIFTS, st.randoms())
def test_totals_always_agree(raw: list[tuple[str, int, str, str, str, int]], random: Any) -> None:
    shifts = build(raw)
    result = analyze(shifts)
    pay = result["earnings"]
    total = Decimal(pay["confirmed"]["gross"])
    assert total == sum(Decimal(d["gross"]) for d in pay["by_day"])
    assert total == sum(Decimal(e["confirmed"]["gross"]) for e in pay["by_employer"])
    # Optional shifts change nothing about confirmed pay.
    alone = analyze([s for s in shifts if s["status"] == "confirmed"])
    assert alone["earnings"]["confirmed"] == pay["confirmed"]
    # Neither does the order things were typed in.
    random.shuffle(shifts)
    again = analyze(shifts)
    assert again["earnings"] == pay
    assert sorted(types(again)) == sorted(types(result))


@settings(max_examples=60, deadline=None)
@given(SHIFTS)
def test_overlaps_match_a_minute_by_minute_check(
    raw: list[tuple[str, int, str, str, str, int]],
) -> None:
    """An independent answer: list every quarter hour each shift covers and intersect the sets."""

    def quarters(s: dict[str, Any]) -> set[int]:
        def at(clock: str) -> int:
            return int(clock[:2]) * 4 + int(clock[3:]) // 15

        first = (date.fromisoformat(s["date"]) - MONDAY).days * 96 + at(s["start"])
        length = (at(s["end"]) - at(s["start"])) % 96
        return set(range(first, first + length))

    # Days 0 to 5 only, so every overlap is inside the week.
    shifts = [s for s in build(raw) if day(0) <= s["date"] <= day(5)]
    covered = {s["id"]: quarters(s) for s in shifts}
    expected = {
        frozenset((a, b)) for a in covered for b in covered if a < b and covered[a] & covered[b]
    }
    found = {
        frozenset(k.split(":")[0] for k in c["keys"]) for c in analyze(shifts)["conflicts"]
    }  # fmt: skip
    assert found == expected


# ---- travel from the transit schedule (timetable at the top of app/synthetic.py)

STOPS = {
    "locations": [
        {"id": "work", "name": "Works", "place_id": WORK, "walk_minutes": 5},
        {"id": "hill", "name": "Hilltop", "place_id": HILLTOP, "walk_minutes": 5},
        {"id": "flat", "name": "Flat", "place_id": HOME, "walk_minutes": 5},
    ]
}


@pytest.fixture
def schedule(synthetic_db: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(db, "DATA_DIR", synthetic_db.parent)


def works_then_hilltop(end: str, start: str, **plan: Any) -> dict[str, Any]:
    return analyze(
        [shift("a", 0, "18:00", end, location_id="work"),
         shift("b", 0, start, "23:59", location_id="hill")],
        **(STOPS | plan),
    )  # fmt: skip


@pytest.mark.usefixtures("schedule")
def test_job_to_job_by_train_and_bus() -> None:
    # Train 22:30, bus 22:55, there 23:10, door 23:15. Leave by 22:30 - 2 - 5 = 22:23.
    result = works_then_hilltop("22:13", "23:15")
    assert result["conflicts"] == []
    (trip,) = result["journeys"]
    assert (trip["leave_by"], trip["arrive"], trip["source"]) == (
        "2027-01-05T04:23:00Z", "2027-01-05T05:15:00Z", "schedule",
    )  # fmt: skip
    assert [leg["route"]["label"] for leg in trip["legs"]] == ["Demo Line", "30"]


@pytest.mark.usefixtures("schedule")
@pytest.mark.parametrize(
    ("end", "expected", "deficit"),
    [("22:14", "LIMITED_BUFFER", 0), ("22:23", "LIMITED_BUFFER", 0),
     ("22:24", "INSUFFICIENT_TRAVEL_TIME", 1)],
)  # fmt: skip
def test_missing_the_connection_by_a_minute(end: str, expected: str, deficit: int) -> None:
    (conflict,) = works_then_hilltop(end, "23:15")["conflicts"]
    assert (conflict["type"], conflict["deficit_minutes"]) == (expected, deficit)


@pytest.mark.usefixtures("schedule")
def test_own_estimate_replaces_the_schedule() -> None:
    result = works_then_hilltop(
        "22:40", "23:15", travel_times=[{"from_id": "work", "to_id": "hill", "minutes": 20}]
    )
    assert result["conflicts"] == []
    assert result["journeys"][0]["source"] == "your_estimate"


@pytest.mark.usefixtures("schedule")
def test_no_service_is_a_conflict_but_an_uncovered_date_is_a_question() -> None:
    plan = STOPS | {"settings": {"max_transfers": 0}}
    (conflict,) = works_then_hilltop("22:13", "23:15", **plan)["conflicts"]
    assert conflict["type"] == "NO_TRANSPORTATION"

    late = [
        shift("a", 0, "18:00", "20:00", location_id="work") | {"date": "2028-03-06"},
        shift("b", 0, "21:00", "22:00", location_id="hill") | {"date": "2028-03-06"},
    ]
    (conflict,) = analyze(late, start="2028-03-06", **STOPS)["conflicts"]
    assert (conflict["type"], conflict["severity"]) == ("UNKNOWN_TRAVEL", "unknown")


@pytest.mark.usefixtures("schedule")
def test_shift_that_ends_after_the_last_train() -> None:
    night = [shift("a", 0, "20:00", "01:30", location_id="work")]
    home = {"home_location_id": "flat"}
    result = analyze(night, **STOPS, settings=home)
    # Getting there also fails: no train runs between 05:00 and 22:00.
    assert types(result) == ["NO_TRANSPORTATION", "NO_TRANSPORTATION"]
    # The shift itself is still worked and paid.
    assert result["earnings"]["clashing"]["gross"] == "0.00"
    # An hour earlier, the 25:30 train is there: free 00:30, at the stop 00:37, a 53 min wait.
    earlier = [shift("a", 0, "20:00", "00:30", location_id="work")]
    (trip,) = [j for j in analyze(earlier, **STOPS, settings=home)["journeys"] if not j["to_key"]]
    assert (trip["leave_by"], trip["arrive"]) == ("2027-01-05T07:23:00Z", "2027-01-05T08:15:00Z")


@pytest.mark.usefixtures("schedule")
def test_a_stop_missing_from_the_schedule_asks_for_a_time() -> None:
    places = [STOPS["locations"][0], STOPS["locations"][1] | {"place_id": "stop:gone"}]
    assert types(works_then_hilltop("22:13", "23:15", locations=places)) == ["UNKNOWN_TRAVEL"]


def test_pay_still_works_when_no_schedule_is_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    result = works_then_hilltop("22:13", "23:15")
    assert types(result) == ["UNKNOWN_TRAVEL"]
    assert result["earnings"]["confirmed"]["minutes"] > 0


# ---- cars and bikes stay where they were left


def by(way: str | None, *pairs: tuple[str, str]) -> dict[str, Any]:
    return {
        "locations": PLACES,
        "settings": {"home_location_id": "home"},
        "travel_times": [
            {"from_id": a, "to_id": b, "minutes": 10, "way": w}
            for a, b, w in [("home", "gym", way), ("gym", "library", "car"),
                            ("home", "library", "car"), *((a, b, way) for a, b in pairs)]
        ],
    }  # fmt: skip


TWO_STOPS = [
    shift("a", 0, "09:00", "11:00", location_id="gym"),
    shift("b", 0, "13:00", "15:00", location_id="library"),
]


@pytest.mark.parametrize(
    ("way", "warned"),
    [("car", False), ("bike", True), ("walk", True), ("shared_ride", True), (None, False)],
)
def test_you_cannot_drive_a_car_you_left_at_home(way: str | None, warned: bool) -> None:
    result = analyze(TWO_STOPS, **by(way))
    found = [c for c in result["conflicts"] if c["type"] == "VEHICLE_ELSEWHERE"]
    # Not saying how you got to the gym is not a mistake: you may well have driven.
    assert bool(found) is warned
    if warned:
        assert found[0]["severity"] == "warning"
        assert "from Gym to Library, but your car is at Home" in found[0]["summary"]


def test_a_car_left_at_work_is_missed_the_next_day() -> None:
    plan = by("car")
    plan["travel_times"] = [
        {"from_id": "home", "to_id": "gym", "minutes": 10, "way": "car"},
        {"from_id": "gym", "to_id": "library", "minutes": 10, "way": "shared_ride"},
        {"from_id": "library", "to_id": "home", "minutes": 10, "way": "shared_ride"},
    ]
    result = analyze([*TWO_STOPS, shift("a", 1, "09:00", "11:00", location_id="gym")], **plan)
    (found,) = [c for c in result["conflicts"] if c["type"] == "VEHICLE_ELSEWHERE"]
    assert "from Home to Gym, but your car is at Gym" in found["summary"]


def test_an_optional_shift_does_not_move_the_car() -> None:
    first, second = TWO_STOPS
    result = analyze([first | {"status": "optional"}, second], **by("walk"))
    assert "VEHICLE_ELSEWHERE" not in types(result)


@pytest.mark.parametrize(("end", "minutes"), [("02:45", 15), ("03:00", 30), ("03:30", 60)])
def test_a_shift_inside_the_hour_that_the_clocks_skip_is_not_lost(end: str, minutes: int) -> None:
    body = shift("a", 0, "02:30", end) | {"date": "2027-03-14"}
    result = analyze([body], start="2027-03-08")
    assert [i["paid_minutes"] for i in result["items"]] == [minutes]
    assert result["earnings"]["confirmed"]["minutes"] == minutes


def test_optional_shifts_that_only_clash_with_each_other_are_a_choice() -> None:
    offers = [
        shift("a", 1, "09:00", "12:00", status="optional"),
        shift("b", 1, "10:00", "12:00", status="optional"),
        shift("b", 2, "10:00", "12:00", status="optional"),
        shift("a", 2, "11:00", "13:00", status="optional"),  # also against the class
    ]
    pay = analyze([*offers, event("class", 2, "12:00", "14:00")])["earnings"]
    assert (pay["optional_rivals"], pay["optional_that_do_not_fit"]) == (3, 1)
    assert pay["optional"]["gross"] == "0.00"  # never a total nobody could earn


def test_trip_minutes_agree_with_the_clock_times_shown() -> None:
    leave, arrive = datetime(2027, 1, 4, 8, 30, 50), datetime(2027, 1, 4, 8, 51, 10)
    assert Trip(leave, arrive, "schedule").minutes == 21


def test_a_trip_of_no_minutes_can_still_cost_money() -> None:
    plan = {
        "locations": PLACES,
        "travel_times": [{"from_id": "home", "to_id": "gym", "minutes": 0, "cost": "9"}],
        "settings": {"home_location_id": "home"},
    }
    travel = analyze([shift("a", 0, "09:00", "12:00", location_id="gym")], **plan)
    assert travel["earnings"]["travel"]["cost"] == "18.00"
