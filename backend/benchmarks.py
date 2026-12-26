"""How long real questions take on the loaded schedule. Exits with an error if one is too slow.

.venv/bin/python -m app.ingest cta       once, for the real CTA schedule
.venv/bin/python benchmarks.py           about half a minute

The last line is the optimizer's worst case: confirmed commitments that overlap while a car is
used. It then keeps every combination, up to a limit, and is allowed to say "not certain".
"""

import random
import resource
import statistics
import sys
import time
from collections.abc import Callable
from contextlib import closing
from datetime import date, datetime, timedelta
from datetime import time as clock
from functools import partial
from typing import Any
from zoneinfo import ZoneInfo

from app.db import open_schedule
from app.journeys import Router
from app.planner.choices import OptimizeIn, optimize
from app.planner.models import Plan
from app.planner.workout import schedule_for, work_out
from app.timetable import warm_up

SEARCHES = 60
JOBS = {  # job: (rate, stop, minutes on foot)
    "Internship": ("28.00", "station:40380", 5),  # Clark/Lake
    "Library": ("16.50", "station:40350", 7),  # UIC-Halsted
    "Gym": ("17.50", "station:41030", 8),  # Polk
    "Bookstore": ("16.00", "station:41320", 4),  # Belmont
}
HOME = "station:41020"  # Logan Square


def busy_week(monday: date) -> dict[str, Any]:
    """Three confirmed shifts and three offers a day, at four jobs across the city."""
    names = list(JOBS)
    commitments = []
    for n in range(21):
        start = (8, 12, 17)[n % 3]
        commitments.append(
            (f"offer-{n}", n // 3, start, start + 3 + n % 3, names[n % 4], "optional")
        )
    for n, weekday in enumerate((0, 2, 4)):
        commitments.append((f"fixed-{n}", weekday, 9, 11, names[n], "confirmed"))
    return {
        "settings": {"home_location_id": "home", "fare": "2.50"},
        "locations": [
            {"id": "home", "name": "Home", "place_id": HOME, "walk_minutes": 6},
            *(
                {"id": name, "name": name, "place_id": stop, "walk_minutes": walk}
                for name, (_, stop, walk) in JOBS.items()
            ),
        ],
        "employers": [
            {
                "id": name, "name": name, "color": "sky", "location_id": name,
                "roles": [{"id": "role", "name": "Role", "rates": [{"hourly": rate}]}],
            }
            for name, (rate, _, _) in JOBS.items()
        ],
        "commitments": [
            {
                "id": key, "kind": "shift", "date": str(monday + timedelta(days=weekday)),
                "start": f"{start:02d}:00", "end": f"{end:02d}:00", "status": status,
                "employer_id": name, "role_id": "role", "location_id": name,
            }
            for key, weekday, start, end, name, status in commitments
        ],
    }  # fmt: skip


def tangled_week(monday: date) -> dict[str, Any]:
    """The same week, with a second commitment over a confirmed one and every trip by car."""
    week = busy_week(monday)
    clash = next(c for c in week["commitments"] if c["id"] == "fixed-0")
    week["commitments"].append(
        clash | {"id": "clash", "employer_id": "Gym", "location_id": "Gym", "start": "10:00"}
    )
    places = ["home", *JOBS]
    week["travel_times"] = [
        {"from_id": a, "to_id": b, "minutes": 15, "way": "car"}
        for i, a in enumerate(places)
        for b in places[i + 1 :]
    ]
    return week


def timed(work: Callable[[], object]) -> float:
    started = time.perf_counter()
    work()
    return time.perf_counter() - started


def main() -> None:
    results: list[tuple[str, float, float]] = []  # what, seconds, most allowed
    with closing(open_schedule()) as conn:
        feed = conn.execute("SELECT * FROM feed").fetchone()
        if feed["is_synthetic"]:
            sys.exit("Load the real schedule first: python -m app.ingest cta")
        results.append(("Load every timetable", timed(lambda: warm_up(conn)), 8))

        first = date.fromisoformat(feed["valid_from"])
        monday = first + timedelta(days=7 - first.weekday())
        places = [r[0] for r in conn.execute("SELECT place_id FROM places ORDER BY place_id")]
        pick = random.Random(1)  # the same trips every run
        noon = datetime.combine(monday, clock(12), ZoneInfo(feed["timezone"]))
        router = Router(conn)
        for name, search in (("leave at", router.depart_after), ("arrive by", router.arrive_by)):
            times = []
            for _ in range(SEARCHES):
                a, b = pick.sample(places, 2)
                when = noon + timedelta(minutes=pick.randrange(-300, 600))
                times.append(timed(partial(search, a, b, when)))
            results.append((f"Trip, {name}, typical", statistics.median(times), 0.5))
            results.append((f"Trip, {name}, slowest of {SEARCHES}", max(times), 2))

    plan = Plan.model_validate(busy_week(monday))

    def week() -> None:
        with schedule_for(plan) as conn:
            work_out(plan, monday, 7, conn)

    ask = OptimizeIn(plan=plan, start=monday)
    results.append(("A new week, checked", timed(week), 3))
    results.append(("The same week again", timed(week), 0.5))
    results.append(("Choose among 21 offers", timed(lambda: optimize(ask)), 5))
    results.append(("Choose again", timed(lambda: optimize(ask)), 1))

    worst = OptimizeIn(plan=Plan.model_validate(tangled_week(monday)), start=monday)
    results.append(("Choose, worst case", timed(lambda: optimize(worst)), 10))

    for what, seconds, limit in results:
        print(f"{what:34}{seconds:8.3f} s{'   TOO SLOW' if seconds > limit else ''}")
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(f"{'Most memory used':34}{peak / (1e6 if sys.platform == 'darwin' else 1e3):8.0f} MB")
    if any(seconds > limit for _, seconds, limit in results):
        sys.exit(1)


if __name__ == "__main__":
    main()
