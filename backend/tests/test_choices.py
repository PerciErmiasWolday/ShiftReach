"""Travel costs, pay periods, goals, pay stubs, choosing shifts, and what-ifs."""

from datetime import date
from decimal import Decimal
from itertools import combinations
from typing import Any

import pytest
from fastapi.testclient import TestClient
from hypothesis import given, settings
from hypothesis import strategies as st
from test_planner import PLACES, day, event, job, shift

from app.main import app
from app.planner.earnings import hourly_after_travel
from app.planner.models import PayPeriod, Plan
from app.planner.optimize import Optimizer, Priority
from app.planner.periods import pay_period_of, week_of
from app.planner.workout import work_out

client = TestClient(app)
MONDAY = day(0)
START = date.fromisoformat(MONDAY)


def post(path: str, **body: Any) -> dict[str, Any]:
    reply = client.post(f"/api/v1/{path}", json=body)
    assert reply.status_code == 200, reply.text
    return dict(reply.json())


def make(commitments: list[dict[str, Any]], **plan: Any) -> dict[str, Any]:
    ids = {c["employer_id"] for c in commitments if c.get("employer_id")}
    return {"employers": [job(i, "20") for i in sorted(ids)], "commitments": commitments} | plan


def offer(*args: Any, **more: Any) -> dict[str, Any]:
    return shift(*args, status="optional", **more)


# ---- travel time and money


def test_effective_hourly_from_the_brief() -> None:
    gross, cost = Decimal("672.50"), Decimal("32.00")
    assert gross - cost == Decimal("640.50")
    assert hourly_after_travel(gross, cost, 32 * 60, 7 * 60) == Decimal("16.42")
    assert hourly_after_travel(Decimal(0), Decimal(0), 0, 0) is None


RIDES = {
    "locations": PLACES,
    "travel_times": [
        {"from_id": "home", "to_id": "gym", "minutes": 20, "cost": "2.50"},
        {"from_id": "gym", "to_id": "library", "minutes": 30, "cost": "4"},
        {"from_id": "library", "to_id": "home", "minutes": 40},
    ],
    "settings": {"home_location_id": "home"},
}


def test_going_straight_to_the_next_job_is_one_trip() -> None:
    plan = make(
        [shift("a", 0, "09:00", "12:00", location_id="gym"),
         shift("b", 0, "14:00", "16:00", location_id="library")],
        **RIDES,
    )  # fmt: skip
    pay = post("schedule/analyze", plan=plan, start=MONDAY)["earnings"]
    assert pay["travel"] == {
        "trips": 3, "minutes": 90, "cost": "6.50", "unknown_trips": 0, "unpriced_trips": 0,
    }  # fmt: skip
    assert pay["after_travel"] == "93.50"  # 5 h at $20, less $6.50
    assert pay["hourly_after_travel"] == "14.38"  # over 5 h of work and 1.5 h of travel


def test_optional_shifts_and_classes_do_not_add_work_travel() -> None:
    plan = make(
        [shift("a", 0, "09:00", "12:00", location_id="gym"),
         offer("b", 0, "14:00", "16:00", location_id="library"),
         event("class", 1, "09:00", "10:00", location_id="library")],
        **RIDES,
    )  # fmt: skip
    travel = post("schedule/analyze", plan=plan, start=MONDAY)["earnings"]["travel"]
    assert (travel["trips"], travel["minutes"]) == (2, 40)  # home, gym, home


def test_days_add_up_to_the_week_for_travel_too() -> None:
    plan = make(
        [shift("a", d, "20:00", "02:00", location_id="gym") for d in (0, 1, 3)], **RIDES
    )  # fmt: skip
    week = post("schedule/analyze", plan=plan, start=MONDAY)["earnings"]["travel"]
    days = [post("schedule/analyze", plan=plan, start=day(d), days=1)["earnings"]["travel"]
            for d in range(7)]  # fmt: skip
    assert week["minutes"] == sum(d["minutes"] for d in days) == 120


def test_too_little_rest_and_too_many_hours() -> None:
    plan = make(
        [shift("a", 0, "15:00", "23:00"), shift("a", 1, "06:00", "14:00")],
        settings={"min_rest_minutes": 600, "max_week_minutes": 900},
    )
    result = post("schedule/analyze", plan=plan, start=MONDAY)
    (conflict,) = result["conflicts"]
    assert (conflict["type"], conflict["severity"]) == ("SHORT_REST", "warning")
    assert "Only 7 hr of rest" in conflict["summary"]
    assert result["earnings"]["minutes_over_limit"] == 60


# ---- periods and goals


@pytest.mark.parametrize(
    ("every", "on", "first", "last"),
    [
        ("week", "2027-01-12", "2027-01-08", "2027-01-14"),
        ("two_weeks", "2027-01-15", "2027-01-15", "2027-01-28"),
        ("two_weeks", "2026-12-31", "2026-12-18", "2026-12-31"),  # before the starting date
        ("half_month", "2027-01-15", "2027-01-01", "2027-01-15"),
        ("half_month", "2027-02-16", "2027-02-16", "2027-02-28"),
        ("month", "2028-02-10", "2028-02-01", "2028-02-29"),
    ],
)
def test_pay_periods(every: Any, on: str, first: str, last: str) -> None:
    rule = PayPeriod(every=every, starts=date(2027, 1, 1))
    found = pay_period_of(date.fromisoformat(on), rule)
    assert [d.isoformat() for d in found] == [first, last]


def test_week_can_start_on_sunday() -> None:
    assert week_of(date(2027, 1, 10), "sunday")[0] == date(2027, 1, 10)
    assert week_of(date(2027, 1, 10), "monday")[0] == date(2027, 1, 4)


FOUR_JOBS = [
    shift("internship", 0, "09:00", "15:00"), shift("internship", 2, "09:00", "15:00"),
    shift("recreation", 1, "17:00", "21:30"), shift("recreation", 3, "17:00", "21:30"),
    shift("library", 4, "10:00", "16:00"), shift("bookstore", 5, "10:00", "15:00"),
]  # fmt: skip
RATES = {"internship": "28.00", "recreation": "17.50", "library": "16.50", "bookstore": "16.00"}


def test_goal_from_the_brief() -> None:
    plan = {
        "commitments": FOUR_JOBS,
        "employers": [job(name, rate) for name, rate in RATES.items()],
        "goals": [{"id": "g", "period": "week", "amount": "800"}],
    }
    (goal,) = post("earnings/outlook", plan=plan, today=day(3))["goals"]
    assert (goal["projected"], goal["remaining"]) == ("672.50", "127.50")
    hours = {m["employer_id"]: m["minutes"] for m in goal["more_work"]}
    assert hours["internship"] == 4 * 60 + 34 and hours["recreation"] == 7 * 60 + 18
    plan["goals"] = [{"id": "g", "period": "week", "amount": "600"}]
    (goal,) = post("earnings/outlook", plan=plan, today=day(3))["goals"]
    assert goal["remaining"] == "0.00" and goal["more_work"] == []


def test_a_goal_met_only_by_shifts_that_clash_says_so() -> None:
    plan = make(
        [shift("a", 0, "09:00", "14:00"), shift("b", 0, "12:00", "17:00")],
        goals=[{"id": "g", "period": "week", "amount": "150"}],
    )
    (goal,) = post("earnings/outlook", plan=plan, today=MONDAY)["goals"]
    assert (goal["projected"], goal["remaining"], goal["clashing"]) == ("200.00", "0.00", "200.00")


def test_pay_period_counts_only_its_own_days_and_job() -> None:
    employers = [
        job("a", "20") | {"pay_period": {"every": "two_weeks", "starts": day(-7)}},
        job("b", "50"),
    ]
    shifts = [shift("a", 6, "22:00", "02:00"), shift("b", 1, "09:00", "10:00")]
    plan = {"employers": employers, "commitments": shifts}
    (period,) = post("earnings/outlook", plan=plan, today=day(2))["pay_periods"]
    assert (period["first"], period["last"]) == (day(-7), day(6))
    assert period["pay"] == {"minutes": 120, "gross": "40.00"}  # the half before midnight


# ---- pay stubs


def record(day_: int, start: str, end: str, **more: Any) -> dict[str, Any]:
    planned = shift("a", day_, "09:00", "13:00")
    return {
        "id": f"r{day_}", "commitment_id": planned["id"], "employer_id": "a", "date": day(day_),
        "planned_minutes": 240, "hourly": "20", "start": start, "end": end,
    } | more  # fmt: skip


def check(records: list[dict[str, Any]], **stub: Any) -> dict[str, Any]:
    plan = make([shift("a", 0, "09:00", "13:00"), shift("a", 1, "09:00", "13:00")])
    plan["records"] = records
    plan["paychecks"] = [
        {"id": "p", "employer_id": "a", "first": MONDAY, "last": day(6)} | stub
    ]  # fmt: skip
    (result,) = post("earnings/outlook", plan=plan, today=MONDAY)["paychecks"]
    return dict(result)


def test_pay_stub_against_recorded_hours() -> None:
    result = check(
        [record(0, "09:00", "14:00", break_minutes=30), record(1, "09:00", "13:00")],
        minutes=480, gross="160",
    )  # fmt: skip
    assert result["planned"] == {"minutes": 480, "gross": "160.00"}
    assert result["expected"] == {"minutes": 510, "gross": "170.00"}
    assert (result["minutes_difference"], result["gross_difference"]) == (-30, "-10.00")
    assert "The pay stub has 30 min fewer than your hours." in result["notes"]
    assert "Breaks were longer than planned on 1 shift." in result["notes"]


def test_extra_paid_time_is_rounded_like_all_other_pay() -> None:
    extra = record(0, "09:00", "13:00", hourly="17.50", extra_minutes=45)  # 13.125
    result = check([extra, record(1, "09:00", "13:00", worked=False)])
    assert result["expected"] == {"minutes": 285, "gross": "83.13"}


def test_missing_records_and_a_different_rate_are_named_not_judged() -> None:
    result = check([record(0, "09:00", "13:00")], minutes=480, gross="144")
    assert (result["recorded_shifts"], result["unrecorded_shifts"]) == (1, 1)
    assert any("$18.00 an hour. Your rates here average $20.00" in n for n in result["notes"])
    words = " ".join(result["notes"]).lower()
    assert not any(w in words for w in ("mistake", "owe", "illegal", "wrong", "stole"))


def test_history_keeps_its_rate_and_survives_deleting_the_shift() -> None:
    plan = make([])
    plan["employers"] = [job("a", "99")]  # a later raise
    plan["records"] = [record(0, "09:00", "13:00", extra_minutes=30)]
    plan["paychecks"] = [{"id": "p", "employer_id": "a", "first": MONDAY, "last": day(6)}]
    (result,) = post("earnings/outlook", plan=plan, today=MONDAY)["paychecks"]
    assert result["expected"] == {"minutes": 270, "gross": "90.00"}


def test_a_shift_that_was_not_worked_earns_nothing() -> None:
    result = check([record(0, "09:00", "13:00", worked=False), record(1, "09:00", "13:00")])
    assert result["expected"] == {"minutes": 240, "gross": "80.00"}


# ---- choosing shifts


def choose(plan: dict[str, Any], **ask: Any) -> dict[str, Any]:
    return post("schedule/optimize", plan=plan, start=MONDAY, **ask)


ABC = {
    "employers": [job("a", "22"), job("b", "18"), job("c", "20")],
    "commitments": [
        offer("a", 0, "09:00", "13:00"),
        offer("b", 0, "11:00", "17:00"),
        offer("c", 0, "14:00", "18:00"),
    ],
}


def jobs_taken(result: dict[str, Any], option: int = 0) -> str:
    return "".join(sorted(key[0] for key in result["options"][option]["take"]))


def test_two_smaller_shifts_beat_the_best_paid_one() -> None:
    result = choose(ABC)
    assert jobs_taken(result) == "ac"
    assert result["options"][0]["added_gross"] == "168.00"
    assert result["best_single"][0] == "b"  # $108, the most for a single shift
    (left,) = result["left_out"]
    assert "overlap" in left["reason"] and result["exact"]


def test_travel_time_changes_the_answer() -> None:
    far = {
        "locations": PLACES,
        "travel_times": [{"from_id": "gym", "to_id": "library", "minutes": 90}],
    }
    a, b, c = ABC["commitments"]
    shifts = [a | {"location_id": "gym"}, b, c | {"location_id": "library"}]
    assert jobs_taken(choose(ABC | far | {"commitments": shifts})) == "b"


def test_travel_cost_changes_the_answer() -> None:
    plan = make(
        [offer("a", 0, "09:00", "10:00", location_id="gym"),
         offer("b", 0, "09:00", "10:00", location_id="library")],
        locations=PLACES, settings={"home_location_id": "home"},
        travel_times=[{"from_id": "home", "to_id": "gym", "minutes": 20, "cost": "9"},
                      {"from_id": "home", "to_id": "library", "minutes": 20, "cost": "1"}],
    )  # fmt: skip
    plan["employers"] = [job("a", "25"), job("b", "20")]
    assert jobs_taken(choose(plan, priority="pay")) == "a"  # $25 against $20
    assert jobs_taken(choose(plan, priority="after_travel")) == "b"  # $7 against $18


def test_where_you_were_still_matters_after_a_shift_with_no_place() -> None:
    # "a" pays more, but from the gym there is no reaching the last shift at the library. The
    # placeless shift between must not make the two morning offers look interchangeable.
    plan = {
        "employers": [job("a", "30"), job("b", "20"), job("c", "20")],
        "commitments": [
            offer("a", 0, "08:00", "10:00", location_id="gym"),
            offer("b", 0, "08:00", "10:00", location_id="library"),
            shift("c", 0, "10:00", "11:00"),
            shift("c", 0, "11:00", "13:00", location_id="library"),
        ],
        "locations": PLACES,
        "travel_times": [{"from_id": "gym", "to_id": "library", "minutes": 90}],
    }
    assert jobs_taken(choose(plan)) == "b"


def test_hours_limit_and_rest_are_never_broken() -> None:
    assert jobs_taken(choose(ABC | {"settings": {"max_week_minutes": 300}})) == "a"
    late = make(
        [shift("a", 0, "15:00", "23:00"), offer("b", 1, "06:00", "10:00")],
        settings={"min_rest_minutes": 600},
    )
    result = choose(late)
    assert result["options"][0]["take"] == []
    assert "rest" in result["left_out"][0]["reason"]


def test_reaching_a_goal_with_the_least_time_or_saying_it_cannot_be_reached() -> None:
    reached = choose(ABC, priority="goal", target="80")
    assert jobs_taken(reached) == "c" or jobs_taken(reached) == "a"
    assert reached["target_reached"] and reached["options"][0]["added_minutes"] == 240
    short = choose(ABC, priority="goal", target="500")
    assert short["target_reached"] is False and jobs_taken(short) == "ac"


def test_favouring_a_job() -> None:
    assert jobs_taken(choose(ABC, priority="employer", employer_id="b")) == "b"


def test_confirmed_commitments_are_untouchable() -> None:
    plan = ABC | {"commitments": [*ABC["commitments"], event("exam", 0, "12:00", "15:00")]}
    result = choose(plan)
    assert result["options"][0]["take"] == [] and len(result["left_out"]) == 3
    assert all("overlap" in x["reason"] for x in result["left_out"])


def test_one_date_of_a_repeating_offer() -> None:
    weekly = offer("a", 0, "09:00", "13:00") | {"repeat": {"weekdays": [0, 1, 2]}}
    plan = make([weekly, event("exam", 1, "09:00", "10:00")])
    result = choose(plan)
    assert [k[-10:] for k in result["options"][0]["take"]] == [day(0), day(2)]
    assert result["options"][0]["added_gross"] == "160.00"


def test_offers_for_days_that_have_passed_are_ignored() -> None:
    assert choose(ABC, today=day(1))["offers"] == []
    assert len(choose(ABC, today=day(0))["offers"]) == 3


def trip(a: str, b: str, minutes: int, **more: Any) -> dict[str, Any]:
    return {"from_id": a, "to_id": b, "minutes": minutes, **more}


AT_HOME = {"locations": PLACES, "settings": {"home_location_id": "home"}}


def test_the_car_has_to_be_there() -> None:
    """The offer is best reached by car from the gym, but the car stayed at home."""
    times = [trip("home", "gym", 20, way="shared_ride"), trip("gym", "library", 10, way="car"),
             trip("home", "library", 15, way="car")]  # fmt: skip
    today = [shift("a", 1, "09:00", "12:00", location_id="gym")]
    after = offer("b", 1, "13:00", "16:00", location_id="library")
    result = choose(make([*today, after], travel_times=times, **AT_HOME))
    assert result["options"][0]["take"] == []
    assert "your car is at" in result["left_out"][0]["reason"]
    # On a day that starts at home it can be driven to.
    other_day = offer("b", 3, "13:00", "16:00", location_id="library")
    result = choose(make([*today, other_day], travel_times=times, **AT_HOME))
    assert len(result["options"][0]["take"]) == 1


def test_a_small_shift_that_strands_the_car_does_not_win() -> None:
    """Taking the first offer leaves the car at the gym, out of reach for the last, better one.
    Both ways of getting to Tuesday look the same except for where the car is."""
    times = [trip("home", "gym", 20, way="car"), trip("gym", "library", 10, way="walk"),
             trip("home", "library", 30, way="shared_ride")]  # fmt: skip
    result = choose(
        make(
            [
                offer("a", 0, "09:00", "10:00", location_id="gym", id="strands"),
                shift("a", 0, "11:00", "12:00", location_id="library"),
                offer("a", 1, "08:00", "09:00", id="anywhere"),
                offer("a", 2, "09:00", "17:00", location_id="gym", id="better"),
            ],
            travel_times=times,
            **AT_HOME,
        )
    )
    assert [k.split(":")[0] for k in result["options"][0]["take"]] == ["anywhere", "better"]


def test_losing_money_more_slowly_is_not_a_better_hourly_rate() -> None:
    times = [trip("home", "gym", 0, cost="90")]
    week = [
        shift("a", 0, "09:00", "10:00", location_id="gym"),  # earns 20, costs 180 to reach
        offer("a", 1, "09:00", "17:00", location_id="gym"),  # earns 160, costs 180
    ]
    result = choose(make(week, travel_times=times, **AT_HOME), priority="hourly")
    assert result["options"][0]["take"] == []


def test_warnings_that_come_with_a_choice_are_reported() -> None:
    times = [trip("gym", "library", 25)]
    week = [
        shift("a", 0, "09:00", "12:00", location_id="gym"),
        offer("b", 0, "12:30", "15:00", location_id="library"),
        shift("a", 1, "09:00", "12:00", location_id="gym"),
        event("class", 1, "12:30", "13:00", location_id="library"),  # tight already
    ]
    (option, *_) = choose(make(week, travel_times=times, locations=PLACES))["options"]
    assert [c["type"] for c in option["conflicts"]] == ["LIMITED_BUFFER"]
    assert option["conflicts"][0]["keys"][1].startswith("b-0")


def test_no_offers() -> None:
    result = choose(make([shift("a", 0, "09:00", "10:00")]))
    assert result["options"][0]["take"] == [] and result["best_single"] is None


def test_a_car_does_not_hide_offers_when_confirmed_shifts_already_overlap() -> None:
    """The search follows the car in its own order, and once refused even the week as it stands."""
    week = [
        offer("a", 0, "06:00", "06:30", location_id="home"),
        shift("a", 0, "06:30", "07:00", location_id="home"),
        shift("a", 0, "07:00", "07:30", location_id="library"),
        shift("a", 0, "07:00", "07:30", location_id="gym", id="other"),
    ]
    times = [trip("home", "gym", 5) | {"way": "car"}, trip("library", "home", 0) | {"way": "car"}]
    (option, *_) = choose(make(week, travel_times=times, **AT_HOME))["options"]
    assert len(option["take"]) == 1


CLOCKS = st.integers(12, 46)  # half hours, 06:00 to 23:00
ITEMS = st.lists(
    st.tuples(
        # Crowded on purpose, with short shifts and mostly offers, so that the choices interact.
        st.sampled_from("abc"), st.sampled_from([0, 0, 0, 1, 2]), CLOCKS, st.integers(1, 9),
        st.sampled_from(["home", "gym", "gym", "library", "library", None]),
        st.sampled_from([True, True, False]), st.booleans(),
    ),
    min_size=2, max_size=8,
)  # fmt: skip
MINUTES = st.integers(0, 24).map(lambda n: n * 5)


@settings(max_examples=400, deadline=None)
@given(
    ITEMS, st.tuples(MINUTES, MINUTES, MINUTES), st.sampled_from([None, 480, 900]),
    st.sampled_from([None, 600]), st.booleans(),
    st.sampled_from(["pay", "after_travel", "hourly", "goal", "employer"]),
    st.tuples(*[st.sampled_from([None, "car", "bike", "shared_ride"])] * 3),
    st.sampled_from([0, 0, 90]),  # sometimes a trip costs more than the shift pays
)  # fmt: skip
def test_the_optimizer_matches_trying_everything(
    items: list[Any], trips: tuple[int, int, int], limit: int | None, rest: int | None,
    has_home: bool, priority: Priority, ways: tuple[Any, ...], ride: int,
) -> None:  # fmt: skip
    """The oracle: every combination, judged by the planner itself and not by the optimizer."""
    commitments = []
    for n, (employer, on, begin, length, place, optional, online) in enumerate(items):
        end = (begin + length) % 48
        more = {"location_id": place, "online": online and place is None, "id": f"i{n}"}
        clock = [f"{h // 2:02d}:{h % 2 * 30:02d}" for h in (begin, end)]
        commitments.append((offer if optional else shift)(employer, on, *clock, **more))
    pairs = [("home", "gym"), ("gym", "library"), ("library", "home")]
    plan = Plan.model_validate(
        {
            "employers": [job("a", "22"), job("b", "18"), job("c", "20")],
            "commitments": commitments,
            "locations": PLACES,
            "travel_times": [
                {"from_id": a, "to_id": b, "minutes": m, "cost": m // 10 + ride, "way": way}
                for (a, b), m, way in zip(pairs, trips, ways, strict=True)
            ],
            "settings": {
                "home_location_id": "home" if has_home else None,
                "max_week_minutes": limit, "min_rest_minutes": rest,
            },
        }
    )  # fmt: skip
    target = Decimal(150)
    search = Optimizer(plan, START, 7, None, target=target, employer_id="b")

    def blocking(p: Plan) -> set[str]:
        found = work_out(p, START, 7, None).conflicts
        reasons = ("SHORT_REST", "VEHICLE_ELSEWHERE")
        return {c.id for c in found if c.severity == "blocking" or c.type in reasons}

    def judge(taken: tuple[str, ...]) -> tuple[Any, ...] | None:
        ids = {k.split(":")[0] for k in taken}
        # Shifts not taken are removed, so only what would really happen is judged.
        kept = [
            c.model_copy(update={"status": "confirmed"}) if c.id in ids else c
            for c in plan.commitments
            if c.status == "confirmed" or c.id in ids
        ]
        p = plan.model_copy(update={"commitments": kept})
        if blocking(p) - before:
            return None
        result = work_out(p, START, 7, None)
        pay, travel = result.earnings.confirmed, result.travel
        if limit is not None and taken and pay.minutes > limit:
            return None
        net, busy = pay.gross - travel.cost, pay.minutes + travel.minutes
        if priority == "pay":
            return (pay.gross,)
        if priority == "after_travel":
            return (net,)
        if priority == "hourly":
            return (net / busy if busy and net > 0 else net,)
        if priority == "goal":
            return (1, -busy) if pay.gross >= target else (0, pay.gross)
        favoured = result.earnings.by_employer.get("b")
        return (favoured.confirmed.gross if favoured else Decimal(0), pay.gross)

    before: set[str] = set()
    before = blocking(
        plan.model_copy(
            update={"commitments": [c for c in plan.commitments if c.status == "confirmed"]}
        )
    )
    keys = [o.key for o in search.offers]
    results = [
        judge(some) for n in range(len(keys) + 1) for some in combinations(keys, n)
    ]  # fmt: skip
    best = max(r for r in results if r is not None)
    assert judge(search.best(priority).taken) == best


# ---- what-ifs


def test_comparing_a_what_if_with_now() -> None:
    now = make([shift("a", 0, "09:00", "13:00"), shift("b", 0, "12:00", "14:00")])
    later = [now["commitments"][0], now["commitments"][1] | {"start": "13:00", "end": "16:00"}]
    result = post("schedule/compare", before=now, after=now | {"commitments": later}, start=MONDAY)
    assert (result["difference"]["gross"], result["difference"]["minutes"]) == ("20.00", 60)
    assert [c["type"] for c in result["resolved_conflicts"]] == ["OVERLAP"]
    assert result["new_conflicts"] == []
    same = post("schedule/compare", before=now, after=now, start=MONDAY)
    assert same["difference"]["gross"] == "0.00" and not same["new_conflicts"]
