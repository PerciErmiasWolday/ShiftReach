"""Compare a pay stub with the hours planned and recorded. States differences, never blame."""

from collections.abc import Iterable
from dataclasses import dataclass, field
from decimal import Decimal
from zoneinfo import ZoneInfo

from app.planner.calendar import ONE_DAY, Occurrence, expand, split_by_day, to_utc
from app.planner.conflicts import spell
from app.planner.earnings import CENT, ZERO, PaidPart, Tally, pay_for
from app.planner.models import Commitment, Paycheck, Plan, Record


@dataclass
class PayCheckResult:
    paycheck: Paycheck
    planned: Tally = field(default_factory=Tally)
    expected: Tally = field(default_factory=Tally)  # recorded times where there are any
    recorded_shifts: int = 0
    unrecorded_shifts: int = 0
    minutes_difference: int | None = None  # reported minus expected
    gross_difference: Decimal | None = None
    notes: list[str] = field(default_factory=list)


def _in_period(parts: Iterable[PaidPart], paycheck: Paycheck) -> Tally:
    total = Tally()
    for part in parts:
        if paycheck.first <= part.date <= paycheck.last:
            total.add(part)
    return total


def recorded_pay(record: Record, tz: ZoneInfo) -> list[PaidPart]:
    """The same pay calculation as for a planned shift, on the times that really happened."""
    if not record.worked:
        return []
    worked = Commitment(
        id=record.id, kind="appointment", date=record.date, start=record.start, end=record.end,
        hourly_override=record.hourly, break_minutes=record.break_minutes,
    )  # fmt: skip
    end_day = record.date if record.end > record.start else record.date + ONE_DAY
    shift = Occurrence(
        commitment=worked, date=record.date, start=to_utc(record.date, record.start, tz),
        end=to_utc(end_day, record.end, tz), employer=None, role=None,
    )  # fmt: skip
    parts = pay_for(shift, tz)
    if record.extra_minutes:
        extra = record.extra_minutes
        gross = None if record.hourly is None else (record.hourly * extra / 60).quantize(CENT)
        parts.append(PaidPart(record.date, extra, record.hourly, gross))
    return parts


def reconcile(plan: Plan, paycheck: Paycheck) -> PayCheckResult:
    tz = ZoneInfo(plan.settings.timezone)
    result = PayCheckResult(paycheck)
    records = {
        (r.commitment_id, r.date): r for r in plan.records if r.employer_id == paycheck.employer_id
    }
    longer_breaks = 0
    unpriced = 0
    for shift in expand(plan, paycheck.first - ONE_DAY, paycheck.last):
        c = shift.commitment
        if not (shift.is_shift and shift.firm and c.employer_id == paycheck.employer_id):
            continue
        if not any(
            paycheck.first <= p.date <= paycheck.last
            for p in split_by_day(shift.start, shift.end, tz)
        ):
            continue
        parts = pay_for(shift, tz)
        _merge(result.planned, _in_period(parts, paycheck))
        record = records.pop((c.id, shift.date), None)
        if record is None:
            result.unrecorded_shifts += 1
        else:
            result.recorded_shifts += 1
            parts = recorded_pay(record, tz)
            longer_breaks += record.worked and record.break_minutes > record.planned_break
        unpriced += any(p.gross is None for p in parts)
        _merge(result.expected, _in_period(parts, paycheck))
    for record in records.values():  # worked, but since deleted from the plan
        if paycheck.first <= record.date <= paycheck.last:
            result.recorded_shifts += 1
            _merge(result.expected, _in_period(recorded_pay(record, tz), paycheck))
    _explain(result, longer_breaks, unpriced)
    return result


def _merge(total: Tally, more: Tally) -> None:
    total.minutes += more.minutes
    total.gross += more.gross


def _explain(result: PayCheckResult, longer_breaks: int, unpriced: int) -> None:
    stub, expected, notes = result.paycheck, result.expected, result.notes
    if result.unrecorded_shifts:
        notes.append(
            f"{_count(result.unrecorded_shifts, 'shift')} without recorded times: "
            "the planned times were used."
        )
    if unpriced:
        notes.append(f"{_count(unpriced, 'shift')} without a pay rate, so the total is too low.")
    if longer_breaks:
        notes.append(f"Breaks were longer than planned on {_count(longer_breaks, 'shift')}.")
    if stub.minutes is not None:
        result.minutes_difference = stub.minutes - expected.minutes
        if result.minutes_difference:
            word = "fewer" if result.minutes_difference < 0 else "more"
            notes.append(
                f"The pay stub has {spell(abs(result.minutes_difference))} {word} than your hours."
            )
    if stub.gross is not None:
        result.gross_difference = stub.gross - expected.gross
    if stub.gross is not None and stub.minutes and expected.minutes and not unpriced:
        paid = (stub.gross * 60 / stub.minutes).quantize(CENT)
        mine = (expected.gross * 60 / expected.minutes).quantize(CENT)
        if abs(paid - mine) > CENT:
            notes.append(
                f"The pay stub works out at ${paid} an hour. Your rates here average ${mine}."
            )
    if result.gross_difference not in (None, ZERO):
        notes.append(
            "Common reasons: overtime or holiday rates, a different pay period, rounding of "
            "clock times, or a rate that changed. Your employer can tell you which."
        )


def _count(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"
