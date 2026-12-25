import sqlite3
from pathlib import Path

import pytest

from app.db import open_schedule
from app.errors import AppError
from app.ingest import FeedError, import_feed
from app.synthetic import write_feed


def build(folder: Path, overrides: dict[str, str | None] | None = None) -> Path:
    write_feed(folder / "feed.zip", overrides)
    target = folder / "schedule.sqlite3"
    import_feed(folder / "feed.zip", "test", synthetic=True, target=target)
    return target


def test_records_feed_facts(conn: sqlite3.Connection) -> None:
    feed = conn.execute("SELECT * FROM feed").fetchone()
    assert (feed["valid_from"], feed["valid_until"]) == ("2026-12-01", "2027-12-31")
    assert (feed["trip_count"], feed["stop_time_count"]) == (17, 48)
    assert feed["max_departure_seconds"] == 26 * 3600 + 10 * 60  # last train reaches home 26:10


def test_leading_zeros_survive(conn: sqlite3.Connection) -> None:
    assert conn.execute("SELECT 1 FROM stops WHERE stop_id = '0101'").fetchone()


def test_same_corner_named_both_ways_is_one_place(conn: sqlite3.Connection) -> None:
    rows = conn.execute("SELECT place_id FROM stops WHERE stop_id IN ('0401', '0402')")
    assert {r[0] for r in rows} == {"stop:0401"}


def test_optional_calendar_dates_may_be_missing(tmp_path: Path) -> None:
    with open_schedule(build(tmp_path, {"calendar_dates.txt": None})) as conn:
        assert conn.execute("SELECT count(*) FROM calendar_exceptions").fetchone()[0] == 0


@pytest.mark.parametrize(
    "overrides",
    [
        {"stop_times.txt": None},
        {"stop_times.txt": "trip_id,stop_id\n"},
        {"stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
                           "NOPE,10:00:00,10:00:00,0101,1\n"},
        {"trips.txt": "route_id,service_id,trip_id\nMISSING,WK,WK-05:00\n"},
        {"frequencies.txt": "trip_id,start_time,end_time,headway_secs\nWK-05:00,1,2,3\n"},
    ],
)  # fmt: skip
def test_bad_feed_is_rejected_and_previous_feed_kept(
    tmp_path: Path, overrides: dict[str, str | None]
) -> None:
    target = build(tmp_path)
    before = target.read_bytes()
    with pytest.raises(FeedError):
        build(tmp_path, overrides)
    assert target.read_bytes() == before
    assert not list(tmp_path.glob("*.staging"))


def test_not_a_zip(tmp_path: Path) -> None:
    (tmp_path / "x.zip").write_text("hello")
    with pytest.raises(FeedError):
        import_feed(tmp_path / "x.zip", "t", synthetic=True, target=tmp_path / "s.sqlite3")


def test_no_schedule_is_reported_not_faked(tmp_path: Path) -> None:
    with pytest.raises(AppError) as caught:
        open_schedule(tmp_path / "missing.sqlite3")
    assert caught.value.code == "GTFS_FEED_UNAVAILABLE"
