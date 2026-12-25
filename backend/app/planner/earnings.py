"""Gross pay. The only place in the application where money is calculated.

Rules, stated once:
  * Money is Decimal. 0.1 + 0.2 is exactly 0.3 here, which is not true of floats.
  * A shift that passes midnight is split there. Each part counts towards its own date, at the
    rate in force on that date, so days, weeks and months always add up without overlaps.
  * An unpaid break comes out of the longest part.
  * Pay is rounded to the cent, half up, once per shift. The parts of a split shift are rounded so
    that they add up to exactly that amount.
  * This is gross pay. No tax, no overtime rules.
"""

from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from app.planner.calendar import DayPart, Occurrence, split_by_day
from app.planner.models import Role

CENT = Decimal("0.01")
ZERO = Decimal("0.00")


@dataclass(frozen=True)
class PaidPart:
    date: date
    minutes: int
    hourly: Decimal | None
    gross: Decimal | None  # None when no rate applies: unknown is not the same as zero


def rate_on(shift: Occurrence, day: date) -> Decimal | None:
    """The shift's own rate if it has one, else the role's latest rate that had started."""
    if shift.commitment.hourly_override is not None:
        return shift.commitment.hourly_override
    return role_rate(shift.role, day) if shift.role else None


def role_rate(role: Role, day: date) -> Decimal | None:
    started = [r for r in role.rates if r.effective_from is None or r.effective_from <= day]
    latest = max(started, key=lambda r: r.effective_from or date.min, default=None)
    return latest.hourly if latest else None


def paid_minutes(parts: list[DayPart], unpaid: int) -> list[int]:
    """Minutes per part after the unpaid break, taken from the longest part first."""
    left = [p.minutes for p in parts]
    for i in sorted(range(len(parts)), key=lambda i: -left[i]):
        taken = min(unpaid, left[i])
        left[i] -= taken
        unpaid -= taken
    return left


def pay_for(shift: Occurrence, tz: ZoneInfo) -> list[PaidPart]:
    parts = split_by_day(shift.start, shift.end, tz)
    exact = rounded_so_far = Decimal(0)
    result = []
    for part, minutes in zip(parts, paid_minutes(parts, shift.break_minutes), strict=True):
        hourly = rate_on(shift, part.date)
        gross = None
        if hourly is not None:
            # Round the running total, not each part, so the parts sum to the rounded shift.
            exact += hourly * minutes / 60
            total = exact.quantize(CENT, ROUND_HALF_UP)
            gross, rounded_so_far = total - rounded_so_far, total
        result.append(PaidPart(part.date, minutes, hourly, gross))
    return result


@dataclass
class Tally:
    minutes: int = 0
    gross: Decimal = ZERO

    def add(self, part: PaidPart) -> None:
        self.minutes += part.minutes
        self.gross += part.gross or ZERO


@dataclass
class EmployerPay:
    employer_id: str
    confirmed: Tally = field(default_factory=Tally)
    optional: Tally = field(default_factory=Tally)
    by_day: dict[date, Tally] = field(default_factory=dict)  # confirmed only


@dataclass
class Earnings:
    confirmed: Tally = field(default_factory=Tally)
    # Shifts being considered that would fit. Never mixed into `confirmed`.
    optional: Tally = field(default_factory=Tally)
    # Confirmed pay from shifts that clash with something, so may not all be earned.
    clashing: Tally = field(default_factory=Tally)
    optional_that_do_not_fit: int = 0  # clash with something confirmed
    optional_rivals: int = 0  # clash only with other optional shifts, so one of them may fit
    shifts_without_rate: int = 0
    confirmed_shifts: int = 0
    by_day: dict[date, Tally] = field(default_factory=dict)  # confirmed only
    by_employer: dict[str, EmployerPay] = field(default_factory=dict)
    by_role: dict[tuple[str, str], Tally] = field(default_factory=dict)  # confirmed only


def hourly_after_travel(
    gross: Decimal, travel_cost: Decimal, paid_minutes: int, travel_minutes: int
) -> Decimal | None:
    """What an hour of the user's time earned, counting the time and money spent getting there."""
    minutes = paid_minutes + travel_minutes
    if not minutes:
        return None
    return ((gross - travel_cost) * 60 / minutes).quantize(CENT, ROUND_HALF_UP)


def summarize(
    shifts: Iterable[Occurrence],
    blocked: set[str],
    days: list[date],
    tz: ZoneInfo,
    rivals: Collection[str] = (),
) -> Earnings:
    """Add up the pay that falls on `days`. `blocked` holds the keys of shifts that clash, and
    `rivals` those among them that clash only with other optional shifts."""
    total = Earnings(by_day={d: Tally() for d in days})
    for shift in shifts:
        if shift.employer is None:
            continue
        inside = [p for p in pay_for(shift, tz) if p.date in total.by_day]
        if not inside:
            continue
        if any(p.gross is None for p in inside):
            total.shifts_without_rate += 1
        clashes = shift.key in blocked
        if not shift.firm and clashes:
            if shift.key in rivals:
                total.optional_rivals += 1
            else:
                total.optional_that_do_not_fit += 1
            continue
        employer = total.by_employer.setdefault(
            shift.employer.id,
            EmployerPay(shift.employer.id, by_day={d: Tally() for d in days}),
        )
        total.confirmed_shifts += shift.firm
        for part in inside:
            if not shift.firm:
                total.optional.add(part)
                employer.optional.add(part)
                continue
            role = total.by_role.setdefault((shift.employer.id, shift.role_id), Tally())
            for tally in (
                role,
                total.confirmed,
                total.by_day[part.date],
                employer.confirmed,
                employer.by_day[part.date],
            ):
                tally.add(part)
            if clashes:
                total.clashing.add(part)
    return total
