"""Endpoints about what could be: goals, pay periods, pay stubs, optional shifts and what-ifs."""

from datetime import date
from decimal import ROUND_CEILING, Decimal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.planner.api import ConflictOut, EarningsOut, TallyOut, _conflicts, _tally, earnings_out
from app.planner.earnings import Tally, role_rate
from app.planner.models import Goal, Plan
from app.planner.optimize import Optimizer, Priority
from app.planner.paycheck import reconcile
from app.planner.periods import WeekStart, month_of, pay_period_of, week_of
from app.planner.workout import WorkOut, schedule_for, work_out

router = APIRouter(prefix="/api/v1")


class OutlookIn(BaseModel):
    plan: Plan
    today: date = Field(ge=date(2000, 1, 1), le=date(2100, 1, 1))
    week_starts: WeekStart = "monday"


class PeriodOut(BaseModel):
    employer_id: str
    first: date
    last: date
    pay: TallyOut


class MoreWorkOut(BaseModel):
    """Hours this role would need. Not an offer: nobody has said these hours exist."""

    employer_id: str
    role_id: str
    hourly: Decimal
    minutes: int


class GoalOut(BaseModel):
    id: str
    first: date
    last: date
    target: Decimal
    projected: Decimal
    clashing: Decimal  # part of `projected` that may not all be earned
    remaining: Decimal
    optional: Decimal  # from optional shifts that fit
    more_work: list[MoreWorkOut]


class PaycheckOut(BaseModel):
    id: str
    planned: TallyOut
    expected: TallyOut
    recorded_shifts: int
    unrecorded_shifts: int
    minutes_difference: int | None
    gross_difference: Decimal | None
    notes: list[str]


class OutlookOut(BaseModel):
    pay_periods: list[PeriodOut]
    goals: list[GoalOut]
    paychecks: list[PaycheckOut]


def goal_dates(goal: Goal, plan: Plan, today: date, starts: WeekStart) -> tuple[date, date]:
    if goal.period == "week":
        return week_of(today, starts)
    if goal.period == "month":
        return month_of(today)
    rule = next((e.pay_period for e in plan.employers if e.id == goal.employer_id), None)
    return pay_period_of(today, rule) if rule else month_of(today)


def minutes_to_earn(amount: Decimal, hourly: Decimal) -> int:
    """Rounded up to a whole minute, so working that long is always enough."""
    return int((amount * 60 / hourly).to_integral_value(ROUND_CEILING))


@router.post("/earnings/outlook")
def outlook(body: OutlookIn) -> OutlookOut:
    plan, today = body.plan, body.today
    periods = []
    for e in plan.employers:
        if e.pay_period:
            first, last = pay_period_of(today, e.pay_period)
            result = work_out(plan, first, (last - first).days + 1, None)
            pay = result.earnings.by_employer.get(e.id)
            periods.append(
                PeriodOut(
                    employer_id=e.id, first=first, last=last,
                    pay=_tally(pay.confirmed if pay else Tally()),
                )
            )  # fmt: skip

    # Rates come from real roles on today's date; a role nobody has priced offers nothing.
    probe = {
        (e.id, r.id): rate
        for e in plan.employers
        for r in e.roles
        if (rate := role_rate(r, today)) is not None and rate > 0
    }
    goals = []
    with schedule_for(plan) as conn:
        for goal in plan.goals:
            first, last = goal_dates(goal, plan, today, body.week_starts)
            result = work_out(plan, first, (last - first).days + 1, conn)
            gross, travel = result.earnings.confirmed.gross, result.travel.cost
            projected = gross - travel if goal.after_travel else gross
            remaining = max(Decimal("0.00"), goal.amount - projected)
            goals.append(
                GoalOut(
                    id=goal.id, first=first, last=last, target=goal.amount, projected=projected,
                    clashing=result.earnings.clashing.gross, remaining=remaining,
                    optional=result.earnings.optional.gross,
                    more_work=[
                        MoreWorkOut(employer_id=e, role_id=r, hourly=rate,
                                    minutes=minutes_to_earn(remaining, rate))
                        for (e, r), rate in sorted(probe.items(), key=lambda x: -x[1])
                    ] if remaining else [],
                )
            )  # fmt: skip
    checks = [reconcile(plan, p) for p in plan.paychecks]
    return OutlookOut(
        pay_periods=periods,
        goals=goals,
        paychecks=[
            PaycheckOut(
                id=c.paycheck.id, planned=_tally(c.planned), expected=_tally(c.expected),
                recorded_shifts=c.recorded_shifts, unrecorded_shifts=c.unrecorded_shifts,
                minutes_difference=c.minutes_difference, gross_difference=c.gross_difference,
                notes=c.notes,
            )
            for c in checks
        ],
    )  # fmt: skip


class OptimizeIn(BaseModel):
    plan: Plan
    start: date = Field(ge=date(2000, 1, 1), le=date(2100, 1, 1))
    days: int = Field(7, ge=1, le=7)
    priority: Priority = "pay"
    target: Decimal | None = Field(None, gt=0, le=1_000_000)
    employer_id: str | None = Field(None, max_length=64)
    today: date | None = None  # offers for earlier days are ignored


class OfferOut(BaseModel):
    key: str
    commitment_id: str
    date: date
    title: str
    gross: Decimal
    minutes: int


class LeftOut(BaseModel):
    key: str
    reason: str


class OptionOut(BaseModel):
    priorities: list[Priority]  # which priorities lead to this schedule
    take: list[str]
    earnings: EarningsOut
    conflicts: list[ConflictOut]  # that these shifts bring with them
    added_gross: Decimal
    added_minutes: int
    added_travel_minutes: int
    added_travel_cost: Decimal


class OptimizeOut(BaseModel):
    now: EarningsOut
    offers: list[OfferOut]
    options: list[OptionOut]  # the one asked for comes first
    left_out: list[LeftOut]  # from the first option
    best_single: str | None  # the best-paid shift that could be taken alone
    target_reached: bool | None
    exact: bool


@router.post("/schedule/optimize")
def optimize(body: OptimizeIn) -> OptimizeOut:
    plan = body.plan
    with schedule_for(plan) as conn:
        search = Optimizer(
            plan,
            body.start,
            body.days,
            conn,
            target=body.target,
            employer_id=body.employer_id,
            not_before=body.today,
        )
        now = work_out(plan, body.start, body.days, conn)
        others: list[Priority] = ["pay", "after_travel", "hourly"]
        priorities = [body.priority, *(p for p in others if p != body.priority)]
        found: dict[tuple[str, ...], list[Priority]] = {}
        exact = True
        for priority in priorities:
            choice = search.best(priority)
            found.setdefault(choice.taken, []).append(priority)
            exact = exact and choice.exact

        options = []
        for taken, reasons in found.items():
            result = work_out(accepting(plan, search, taken), body.start, body.days, conn)
            pay, before = result.earnings.confirmed, now.earnings.confirmed
            options.append(
                OptionOut(
                    priorities=reasons, take=list(taken), earnings=earnings_out(result, plan),
                    conflicts=[
                        ConflictOut.model_validate(c, from_attributes=True)
                        for c in search.brings(taken)
                    ],
                    added_gross=pay.gross - before.gross,
                    added_minutes=pay.minutes - before.minutes,
                    added_travel_minutes=result.travel.minutes - now.travel.minutes,
                    added_travel_cost=result.travel.cost - now.travel.cost,
                )
            )  # fmt: skip
        chosen = options[0]
        alone = [
            o
            for o in search.offers
            if not search.problems([o.key]) and not search.over_limit([o.key])
        ]
        worth = {o.key: search.pay(search.by_key[o.key]) for o in search.offers}
        single = max(alone, key=lambda o: worth[o.key][0], default=None)
        left_out = [
            LeftOut(key=o.key, reason=why_not(search, chosen.take, o.key))
            for o in search.offers
            if o.key not in chosen.take
        ]
    return OptimizeOut(
        now=earnings_out(now, plan),
        offers=[
            OfferOut(
                key=o.key, commitment_id=o.commitment.id, date=o.date, title=o.title,
                gross=worth[o.key][0], minutes=worth[o.key][1],
            )
            for o in search.offers
        ],
        options=options,
        left_out=left_out,
        best_single=single.key if single else None,
        target_reached=chosen.earnings.confirmed.gross >= body.target if body.target else None,
        exact=exact,
    )  # fmt: skip


def accepting(plan: Plan, search: Optimizer, taken: tuple[str, ...]) -> Plan:
    """A copy of the plan with these dates confirmed. One date of a series becomes its own entry."""
    commitments = list(plan.commitments)
    for n, key in enumerate(taken):
        o = search.by_key[key]
        index = next(i for i, c in enumerate(commitments) if c.id == o.commitment.id)
        old = commitments[index]
        if old.repeat is None:
            commitments[index] = old.model_copy(update={"status": "confirmed"})
        else:
            commitments[index] = old.model_copy(update={"skip_dates": [*old.skip_dates, o.date]})
            commitments.append(
                old.model_copy(
                    update={"id": f"accepted-{n}", "date": o.date, "repeat": None,
                            "skip_dates": [], "status": "confirmed"}
                )
            )  # fmt: skip
    return plan.model_copy(update={"commitments": commitments})


def why_not(search: Optimizer, taken: list[str], key: str) -> str:
    alone = [c for c in search.problems([key]) if key in c.keys]
    if alone:
        return alone[0].summary
    together = [c for c in search.problems([*taken, key]) if key in c.keys]
    if together:
        return together[0].summary
    if search.over_limit([key]) or search.over_limit([*taken, key]):
        return "It would go over your weekly hours limit."
    if not search.pay(search.by_key[key])[0]:
        return "It has no pay rate, so it cannot be compared."
    return "It fits, but the choice above does better on what you asked for."


class CompareIn(BaseModel):
    before: Plan
    after: Plan
    start: date = Field(ge=date(2000, 1, 1), le=date(2100, 1, 1))
    days: int = Field(7, ge=1, le=42)


class DifferenceOut(BaseModel):
    gross: Decimal
    minutes: int
    travel_minutes: int
    travel_cost: Decimal
    after_travel: Decimal
    hourly_after_travel: Decimal | None


class CompareOut(BaseModel):
    before: EarningsOut
    after: EarningsOut
    difference: DifferenceOut
    new_conflicts: list[ConflictOut]
    resolved_conflicts: list[ConflictOut]


def _names(result: WorkOut, conflicts: list[ConflictOut]) -> dict[str, tuple[str, ...]]:
    """Clashes by kind, title and date. Changing one date of a series gives it a new id, and a
    clash that only got longer or shorter is still the same clash."""
    named = {o.key: f"{o.title} {o.date}" for o in result.everything}
    return {c.id: (c.type, *(named[k] for k in c.keys)) for c in conflicts}


@router.post("/schedule/compare")
def compare(body: CompareIn) -> CompareOut:
    """What a change would do. Both plans are worked out in full; nothing is estimated."""
    with schedule_for(body.before) as conn, schedule_for(body.after) as conn_after:
        old = work_out(body.before, body.start, body.days, conn)
        new = work_out(body.after, body.start, body.days, conn_after)
    before, after = earnings_out(old, body.before), earnings_out(new, body.after)
    old_conflicts, new_conflicts = _conflicts(old), _conflicts(new)
    old_ids, new_ids = _names(old, old_conflicts), _names(new, new_conflicts)
    hourly = None
    if before.hourly_after_travel is not None and after.hourly_after_travel is not None:
        hourly = after.hourly_after_travel - before.hourly_after_travel
    return CompareOut(
        before=before,
        after=after,
        difference=DifferenceOut(
            gross=after.confirmed.gross - before.confirmed.gross,
            minutes=after.confirmed.minutes - before.confirmed.minutes,
            travel_minutes=after.travel.minutes - before.travel.minutes,
            travel_cost=after.travel.cost - before.travel.cost,
            after_travel=after.after_travel - before.after_travel,
            hourly_after_travel=hourly,
        ),
        new_conflicts=[c for c in new_conflicts if new_ids[c.id] not in old_ids.values()],
        resolved_conflicts=[c for c in old_conflicts if old_ids[c.id] not in new_ids.values()],
    )
