"""Everything known about a stretch of days. Each endpoint starts from this one calculation."""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from app.db import open_schedule
from app.errors import AppError
from app.planner.calendar import ONE_DAY, Occurrence, expand, split_by_day
from app.planner.commute import WorkTravel, work_travel
from app.planner.conflicts import (
    Conflict,
    Journey,
    cannot_attend,
    check_rest,
    check_travel,
    check_vehicles,
    find_overlaps,
    only_rivals,
)
from app.planner.earnings import Earnings, summarize
from app.planner.models import Plan
from app.planner.travel import Travel


@contextmanager
def schedule_for(plan: Plan) -> Iterator[sqlite3.Connection | None]:
    """The transit schedule, when the plan uses it and one is loaded.

    Pay and overlaps do not need it, so a missing schedule must not stop them. Trips that depend
    on it are then reported as unknown.
    """
    conn = None
    if any(p.place_id for p in plan.locations):
        with suppress(AppError):
            conn = open_schedule()
    try:
        yield conn
    finally:
        if conn is not None:
            conn.close()


@dataclass(frozen=True)
class WorkOut:
    dates: list[date]
    everything: list[Occurrence]  # includes a day either side
    inside: list[Occurrence]
    conflicts: list[Conflict]  # among everything
    journeys: list[Journey]
    earnings: Earnings
    travel: WorkTravel  # confirmed work only

    @property
    def shown_conflicts(self) -> list[Conflict]:
        shown = {o.key for o in self.inside}
        starts = {o.key: o.start for o in self.everything}
        return sorted(
            (c for c in self.conflicts if shown.intersection(c.keys)),
            key=lambda c: (starts[c.keys[0]], c.id),
        )


def work_out(plan: Plan, start: date, days: int, conn: sqlite3.Connection | None) -> WorkOut:
    tz = ZoneInfo(plan.settings.timezone)
    dates = [start + timedelta(days=i) for i in range(days)]
    # A day either side: a shift can run in from yesterday, or clash with tomorrow morning.
    everything = expand(plan, dates[0] - ONE_DAY, dates[-1] + ONE_DAY)
    finder = Travel(plan, conn)
    travel_conflicts, journeys = check_travel(everything, plan, finder)
    rest = check_rest(everything, plan.settings.min_rest_minutes)
    conflicts = find_overlaps(everything) + travel_conflicts + rest
    inside = [
        o for o in everything if any(p.date in dates for p in split_by_day(o.start, o.end, tz))
    ]
    # Optional shifts change the route, so confirmed travel is worked out without them.
    firm = [o for o in everything if o.firm]
    confirmed = journeys if len(firm) == len(everything) else check_travel(firm, plan, finder)[1]
    conflicts += check_vehicles(confirmed, plan)
    return WorkOut(
        dates=dates,
        everything=everything,
        inside=inside,
        conflicts=conflicts,
        journeys=journeys,
        earnings=summarize(
            inside,
            cannot_attend(everything, conflicts),
            dates,
            tz,
            only_rivals(everything, conflicts),
        ),
        travel=work_travel(confirmed, {o.key: o for o in firm}, plan, set(dates)),
    )
