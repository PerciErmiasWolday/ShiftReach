"""POST /api/v1/schedule/analyze. Stateless: the plan arrives, is analysed, and is forgotten."""

from datetime import date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.planner.calendar import Occurrence, split_by_day
from app.planner.conflicts import ConflictType, Severity
from app.planner.earnings import Tally, hourly_after_travel, pay_for
from app.planner.models import Plan
from app.planner.workout import WorkOut, schedule_for, work_out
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


class RolePayOut(BaseModel):
    employer_id: str
    role_id: str
    minutes: int
    gross: Decimal


class TravelOut(BaseModel):
    """Trips to, from and between confirmed shifts."""

    trips: int
    minutes: int
    cost: Decimal
    unknown_trips: int
    unpriced_trips: int


class EarningsOut(BaseModel):
    confirmed: TallyOut
    optional: TallyOut
    clashing: TallyOut
    optional_that_do_not_fit: int
    optional_rivals: int  # clash only with each other
    shifts_without_rate: int
    confirmed_shifts: int
    by_day: list[TallyOut]
    by_employer: list[EmployerPayOut]
    by_role: list[RolePayOut]
    travel: TravelOut
    after_travel: Decimal
    hourly_after_travel: Decimal | None  # counts paid and travelling time
    minutes_over_limit: int


class AnalysisOut(BaseModel):
    start: date
    dates: list[date]
    items: list[ItemOut]
    journeys: list[JourneyOut]
    conflicts: list[ConflictOut]
    earnings: EarningsOut


def _tally(t: Tally) -> TallyOut:
    return TallyOut(minutes=t.minutes, gross=t.gross)


def _conflicts(result: WorkOut) -> list[ConflictOut]:
    return [ConflictOut.model_validate(c, from_attributes=True) for c in result.shown_conflicts]


def earnings_out(result: WorkOut, plan: Plan) -> EarningsOut:
    pay, travel = result.earnings, result.travel
    limit = plan.settings.max_week_minutes
    return EarningsOut(
        confirmed=_tally(pay.confirmed),
        optional=_tally(pay.optional),
        clashing=_tally(pay.clashing),
        optional_that_do_not_fit=pay.optional_that_do_not_fit,
        optional_rivals=pay.optional_rivals,
        shifts_without_rate=pay.shifts_without_rate,
        confirmed_shifts=pay.confirmed_shifts,
        by_day=[_tally(pay.by_day[d]) for d in result.dates],
        by_employer=[
            EmployerPayOut(
                employer_id=e.id,
                confirmed=_tally(found.confirmed),
                optional=_tally(found.optional),
                by_day=[_tally(found.by_day[d]) for d in result.dates],
            )
            for e in plan.employers
            if (found := pay.by_employer.get(e.id))
        ],
        by_role=[
            RolePayOut(employer_id=e.id, role_id=r.id, minutes=t.minutes, gross=t.gross)
            for e in plan.employers
            for r in e.roles
            if (t := pay.by_role.get((e.id, r.id)))
        ],
        travel=TravelOut.model_validate(travel, from_attributes=True),
        after_travel=pay.confirmed.gross - travel.cost,
        hourly_after_travel=hourly_after_travel(
            pay.confirmed.gross, travel.cost, pay.confirmed.minutes, travel.minutes
        ),
        minutes_over_limit=max(0, pay.confirmed.minutes - limit)
        if limit is not None and len(result.dates) == 7
        else 0,
    )


@router.post("/analyze")
def analyze(body: AnalyzeIn) -> AnalysisOut:
    plan, tz = body.plan, ZoneInfo(body.plan.settings.timezone)
    with schedule_for(plan) as conn:
        result = work_out(plan, body.start, body.days, conn)
    shown = {o.key for o in result.inside}
    return AnalysisOut(
        start=body.start,
        dates=result.dates,
        items=[_item(o, tz) for o in result.inside],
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
            for j in result.journeys
            if j.from_key in shown or j.to_key in shown
        ],
        conflicts=_conflicts(result),
        earnings=earnings_out(result, plan),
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
