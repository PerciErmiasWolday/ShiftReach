from datetime import UTC, date, datetime, time
from zoneinfo import ZoneInfo

import pytest

from app.gtfs_time import local_instant, parse_gtfs_time, service_day_start

CHICAGO = ZoneInfo("America/Chicago")


@pytest.mark.parametrize(
    ("text", "seconds"),
    [("00:00:00", 0), ("23:45:00", 85500), ("24:15:00", 87300), ("25:30:00", 91800),
     ("26:05:00", 93900), ("7:05:09", 25509)],
)  # fmt: skip
def test_parses_times_past_midnight(text: str, seconds: int) -> None:
    assert parse_gtfs_time(text) == seconds


@pytest.mark.parametrize("text", ["12:60:00", "12:00:60", "-1:00:00", "12:00", "", "noon"])
def test_rejects_malformed_times(text: str) -> None:
    with pytest.raises(ValueError):
        parse_gtfs_time(text)


def test_service_day_starts_at_midnight_on_ordinary_days() -> None:
    assert service_day_start(date(2027, 1, 4), CHICAGO) == datetime(2027, 1, 4, 6, tzinfo=UTC)


def test_service_day_start_when_clocks_change() -> None:
    # Spring forward: noon CDT is 17:00 UTC, so the day "starts" at 11 PM CST the night before.
    assert service_day_start(date(2027, 3, 14), CHICAGO) == datetime(2027, 3, 14, 5, tzinfo=UTC)
    # Fall back: noon CST is 18:00 UTC, so it starts at 1 AM CDT.
    assert service_day_start(date(2027, 11, 7), CHICAGO) == datetime(2027, 11, 7, 6, tzinfo=UTC)


def test_local_time_skipped_by_clock_change_is_rejected() -> None:
    with pytest.raises(ValueError, match="does not exist"):
        local_instant(date(2027, 3, 14), time(2, 30), CHICAGO)
