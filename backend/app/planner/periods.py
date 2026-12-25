"""Weeks, months and pay periods as first and last dates, both included."""

from calendar import monthrange
from datetime import date, timedelta
from typing import Literal

from app.planner.models import PayPeriod

WeekStart = Literal["monday", "sunday"]


def week_of(day: date, starts: WeekStart) -> tuple[date, date]:
    back = day.weekday() if starts == "monday" else (day.weekday() + 1) % 7
    first = day - timedelta(days=back)
    return first, first + timedelta(days=6)


def month_of(day: date) -> tuple[date, date]:
    return day.replace(day=1), day.replace(day=monthrange(day.year, day.month)[1])


def pay_period_of(day: date, rule: PayPeriod) -> tuple[date, date]:
    if rule.every == "month":
        return month_of(day)
    if rule.every == "half_month":
        first, last = month_of(day)
        return (first, day.replace(day=15)) if day.day <= 15 else (day.replace(day=16), last)
    length = 7 if rule.every == "week" else 14
    # Python's // rounds down for negative numbers too, so days before `starts` work.
    first = rule.starts + timedelta(days=(day - rule.starts).days // length * length)
    return first, first + timedelta(days=length - 1)
