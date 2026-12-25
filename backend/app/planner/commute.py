"""What getting to and from work takes, in minutes and money."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from app.planner.calendar import Occurrence
from app.planner.conflicts import Journey
from app.planner.earnings import ZERO
from app.planner.models import Plan


@dataclass
class WorkTravel:
    trips: int = 0
    minutes: int = 0
    cost: Decimal = ZERO
    unknown_trips: int = 0  # no travel time, so missing from the totals
    unpriced_trips: int = 0  # by bus or train, with no fare set


def price(journey: Journey, plan: Plan) -> Decimal | None:
    """None when the user has not said what a ride costs."""
    trip = journey.trip
    if trip is None:
        return None
    if trip.journey:
        return plan.settings.fare if trip.journey.rides else ZERO
    ends = {journey.from_location, journey.to_location}
    own = next((t for t in plan.travel_times if {t.from_id, t.to_id} == ends), None)
    return (own.cost if own else None) or ZERO


def is_for_work(journey: Journey, items: Mapping[str, Occurrence]) -> bool:
    ends = [items.get(k) for k in (journey.from_key, journey.to_key) if k]
    return any(o is not None and o.is_shift for o in ends)


def travel_day(journey: Journey, items: Mapping[str, Occurrence]) -> date:
    """The day of the commitment it leads to, or of the one it leads home from."""
    return items[journey.to_key or journey.from_key or ""].date


def work_travel(
    journeys: list[Journey], items: Mapping[str, Occurrence], plan: Plan, days: set[date]
) -> WorkTravel:
    """Each trip counts once. Going straight from one job to the next is one trip, not two."""
    total = WorkTravel()
    for j in journeys:
        if not is_for_work(j, items) or travel_day(j, items) not in days:
            continue
        if j.trip is None:
            total.unknown_trips += 1
        elif j.trip.minutes or j.from_location != j.to_location:
            total.trips += 1
            total.minutes += j.trip.minutes
            cost = price(j, plan)
            total.cost += cost or ZERO
            total.unpriced_trips += cost is None
    return total
