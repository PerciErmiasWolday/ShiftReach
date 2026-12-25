"""GTFS time handling.

A GTFS time such as 25:30:00 is NOT a clock time. It is a number of seconds counted from the
start of a *service day*, and a service day can run past midnight: Friday's 25:30:00 train
leaves at 1:30 AM on Saturday, but it still belongs to Friday's schedule.

The specification defines the start of the service day as "noon minus 12 hours". On most days
that is midnight. On the two days a year the clocks change it is not, which is why we never
simply add seconds to local midnight.
"""

import re
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

_TIME = re.compile(r"(\d{1,3}):([0-5]\d):([0-5]\d)")


def parse_gtfs_time(text: str) -> int:
    """'25:30:00' -> 91800. Raises ValueError for anything malformed or negative."""
    match = _TIME.fullmatch(text.strip())
    if match is None:
        raise ValueError(f"Invalid GTFS time: {text!r}")
    hours, minutes, seconds = map(int, match.groups())
    return hours * 3600 + minutes * 60 + seconds


def service_day_start(service_date: date, tz: ZoneInfo) -> datetime:
    """The UTC instant that second 0 of a service day refers to."""
    noon = datetime.combine(service_date, time(12), tzinfo=tz)
    # Subtract in UTC: Python ignores clock changes when both datetimes share a local zone.
    return noon.astimezone(UTC) - timedelta(hours=12)


def local_instant(day: date, clock: time, tz: ZoneInfo) -> datetime:
    """A wall-clock time as a UTC instant.

    Raises ValueError for times skipped when clocks go forward. When clocks go back, a repeated
    time resolves to its first occurrence.
    """
    instant = datetime.combine(day, clock, tzinfo=tz).astimezone(UTC)
    if instant.astimezone(tz).replace(tzinfo=None) != datetime.combine(day, clock):
        raise ValueError(f"{clock:%H:%M} does not exist on {day}: the clocks go forward.")
    return instant
