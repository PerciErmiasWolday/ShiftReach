"""POST /api/v1/schedule/analyze. Stateless: the plan arrives, is analysed, and is forgotten."""

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.db import open_schedule
from app.errors import AppError
from app.planner.calendar import ONE_DAY, Occurrence, expand, split_by_day
from app.planner.conflicts import (
    ConflictType,
    Severity,
    cannot_attend,
    check_travel,
    find_overlaps,
)
from app.planner.earnings import Tally, pay_for, summarize
from app.planner.models import Plan
from app.planner.travel import Travel
from app.schemas import LegOut

router = APIRouter(prefix="/api/v1/schedule")


class AnalyzeIn(BaseModel):
    plan: Plan
    start: date = Field(ge=date(2000, 1, 1), le=date(2100, 1, 1))
    days: int = Field(7, ge=1, le=42)


class PartOut(BaseModel):
    """One day's worth of an item, in minutes after local midnight, ready to draw."""

    date: date
    start_minute: int
    end_minute: int


class ItemOut(BaseModel):
    key: str
    commitment_id: str
    title: str
    date: date
    start: datetime
    end: datetime
    firm: bool
    parts: list[PartOut]
    paid_minutes: int
    hourly: Decimal | None
    gross: Decimal | None


class JourneyOut(BaseModel):
    from_key: str | None
    to_key: str | None
    from_location: str
    to_location: str
    minutes: int | None
    source: str | None
    leave_by: datetime | None
    arrive: datetime | None
    legs: list[LegOut]  # empty for estimates


class ConflictOut(BaseModel):
    id: str
    type: ConflictType
    severity: Severity
    keys: list[str]
    summary: str
    available_minutes: int
    required_minutes: int | None
    deficit_minutes: int
    closing_minutes: int
    travel_minutes: int | None
    preparation_minutes: int
    from_location: str | None
    to_location: str | None
    leave_by: datetime | None
    free_from: datetime | None
    source: str | None
    suggestions: list[str]


class TallyOut(BaseModel):
    minutes: int
    gross: Decimal


class EmployerPayOut(BaseModel):
    employer_id: str
    confirmed: TallyOut
    optional: TallyOut
    by_day: list[TallyOut]


class EarningsOut(BaseModel):
    confirmed: TallyOut
    optional: TallyOut
    clashing: TallyOut
    optional_that_do_not_fit: int
    shifts_without_rate: int
    confirmed_shifts: int
    by_day: list[TallyOut]
    by_employer: list[EmployerPayOut]


class AnalysisOut(BaseModel):
    start: date
    dates: list[date]
    items: list[ItemOut]
    journeys: list[JourneyOut]
    conflicts: list[ConflictOut]
    earnings: EarningsOut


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


@router.post("/analyze")
def analyze(body: AnalyzeIn) -> AnalysisOut:
    plan, tz = body.plan, ZoneInfo(body.plan.settings.timezone)
    dates = [body.start + timedelta(days=i) for i in range(body.days)]
    # A day either side: a shift can run in from yesterday, or clash with tomorrow morning.
    everything = expand(plan, dates[0] - ONE_DAY, dates[-1] + ONE_DAY)
    with schedule_for(plan) as conn:
        travel_conflicts, journeys = check_travel(everything, plan, Travel(plan, conn))
    conflicts = find_overlaps(everything) + travel_conflicts

    inside = [
        o for o in everything if any(p.date in dates for p in split_by_day(o.start, o.end, tz))
    ]
    shown = {o.key for o in inside}
    starts = {o.key: o.start for o in everything}
    earnings = summarize(inside, cannot_attend(everything, conflicts), dates, tz)

    def tally(t: Tally) -> TallyOut:
        return TallyOut(minutes=t.minutes, gross=t.gross)

    return AnalysisOut(
        start=body.start,
        dates=dates,
        items=[_item(o, tz) for o in inside],
        journeys=[
            JourneyOut(
                from_key=j.from_key,
                to_key=j.to_key,
                from_location=j.from_location,
                to_location=j.to_location,
                minutes=j.trip.minutes if j.trip else None,
                source=j.trip.source if j.trip else None,
                leave_by=j.trip.leave if j.trip else None,
                arrive=j.trip.arrive if j.trip else None,
                legs=[
                    LegOut.model_validate(leg, from_attributes=True) for leg in j.trip.journey.legs
                ]
                if j.trip and j.trip.journey
                else [],
            )
            for j in journeys
            if j.from_key in shown or j.to_key in shown
        ],
        conflicts=[
            ConflictOut.model_validate(c, from_attributes=True)
            for c in sorted(conflicts, key=lambda c: (starts[c.keys[0]], c.id))
            if shown.intersection(c.keys)
        ],
        earnings=EarningsOut(
            confirmed=tally(earnings.confirmed),
            optional=tally(earnings.optional),
            clashing=tally(earnings.clashing),
            optional_that_do_not_fit=earnings.optional_that_do_not_fit,
            shifts_without_rate=earnings.shifts_without_rate,
            confirmed_shifts=earnings.confirmed_shifts,
            by_day=[tally(earnings.by_day[d]) for d in dates],
            by_employer=[
                EmployerPayOut(
                    employer_id=e.id,
                    confirmed=tally(pay.confirmed),
                    optional=tally(pay.optional),
                    by_day=[tally(pay.by_day[d]) for d in dates],
                )
                for e in plan.employers
                if (pay := earnings.by_employer.get(e.id))
            ],
        ),
    )


def _item(o: Occurrence, tz: ZoneInfo) -> ItemOut:
    paid = pay_for(o, tz) if o.commitment.kind == "shift" else []
    amounts = [p.gross for p in paid if p.gross is not None]
    parts = []
    for p in split_by_day(o.start, o.end, tz):
        begin, finish = p.start.astimezone(tz), p.end.astimezone(tz)
        parts.append(
            PartOut(
                date=p.date,
                start_minute=begin.hour * 60 + begin.minute,
                end_minute=finish.hour * 60 + finish.minute if finish.date() == p.date else 1440,
            )
        )
    return ItemOut(
        key=o.key,
        commitment_id=o.commitment.id,
        title=o.title,
        date=o.date,
        start=o.start,
        end=o.end,
        firm=o.firm,
        parts=parts,
        paid_minutes=sum(p.minutes for p in paid),
        hourly=paid[0].hourly if paid else None,
        gross=sum(amounts, Decimal(0)) if paid and len(amounts) == len(paid) else None,
    )
