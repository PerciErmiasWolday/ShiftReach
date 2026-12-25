"""The schedule database.

One SQLite file holds exactly one feed. An import builds a new file beside the active one and
swaps it in with an atomic rename, so:
  * a failed import leaves the previous schedule untouched;
  * a request that already opened the old file keeps reading it, so records from two feeds can
    never be mixed.
"""

import os
import sqlite3
from pathlib import Path

from app.errors import AppError

DATA_DIR = Path(os.environ.get("SHIFTREACH_DATA_DIR", Path(__file__).parents[2] / "data"))


def active_db_path() -> Path:
    return DATA_DIR / "schedule.sqlite3"


# Text GTFS ids are kept exactly as published (leading zeros matter). stop_times refers to trips
# and stops by small integer keys instead, because that table has millions of rows.
SCHEMA = """
CREATE TABLE feed (
    source_url TEXT NOT NULL,
    is_synthetic INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    retrieved_at TEXT NOT NULL,
    timezone TEXT NOT NULL,
    agency_name TEXT NOT NULL,
    valid_from TEXT NOT NULL,
    valid_until TEXT NOT NULL,
    max_departure_seconds INTEGER NOT NULL,
    route_count INTEGER NOT NULL,
    stop_count INTEGER NOT NULL,
    trip_count INTEGER NOT NULL,
    stop_time_count INTEGER NOT NULL
);
-- What a rider would call one stop: a rail station with all its platforms, or the bus stops
-- on every side of the same intersection.
CREATE TABLE places (
    place_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_station INTEGER NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    routes TEXT NOT NULL DEFAULT '[]',
    search_text TEXT NOT NULL DEFAULT ''
);
CREATE TABLE stops (
    stop_key INTEGER PRIMARY KEY,
    stop_id TEXT NOT NULL UNIQUE,
    stop_name TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    place_id TEXT NOT NULL REFERENCES places(place_id)
);
CREATE TABLE routes (
    route_id TEXT PRIMARY KEY,
    short_name TEXT NOT NULL,
    long_name TEXT NOT NULL,
    route_type INTEGER NOT NULL,
    color TEXT NOT NULL,
    text_color TEXT NOT NULL
);
CREATE TABLE service_calendars (
    service_id TEXT PRIMARY KEY,
    monday INTEGER, tuesday INTEGER, wednesday INTEGER, thursday INTEGER,
    friday INTEGER, saturday INTEGER, sunday INTEGER,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL
);
CREATE TABLE calendar_exceptions (
    service_date TEXT NOT NULL,
    service_id TEXT NOT NULL,
    exception_type INTEGER NOT NULL CHECK (exception_type IN (1, 2)),
    PRIMARY KEY (service_date, service_id)
) WITHOUT ROWID;
CREATE TABLE trips (
    trip_key INTEGER PRIMARY KEY,
    trip_id TEXT NOT NULL UNIQUE,
    route_id TEXT NOT NULL REFERENCES routes(route_id),
    service_id TEXT NOT NULL,
    headsign TEXT NOT NULL
);
-- Clustered on (trip, sequence): "what comes later on this trip?" is one contiguous read.
CREATE TABLE stop_times (
    trip_key INTEGER NOT NULL REFERENCES trips(trip_key),
    stop_sequence INTEGER NOT NULL,
    stop_key INTEGER NOT NULL REFERENCES stops(stop_key),
    arrival_seconds INTEGER,
    departure_seconds INTEGER,
    pickup_type INTEGER NOT NULL,
    drop_off_type INTEGER NOT NULL,
    PRIMARY KEY (trip_key, stop_sequence)
) WITHOUT ROWID;
"""

# Built after the bulk insert: sorting once is much cheaper than updating per row.
INDEXES = """
-- "What leaves this stop between these two times?"
CREATE INDEX idx_stop_times_departures ON stop_times (stop_key, departure_seconds);
-- "Which platforms or kerbs make up this place?"
CREATE INDEX idx_stops_place ON stops (place_id);
"""


def open_schedule(path: Path | None = None) -> sqlite3.Connection:
    """Open the active schedule read-only."""
    path = path or active_db_path()
    if not path.exists():
        raise AppError(
            "GTFS_FEED_UNAVAILABLE",
            "No transit schedule has been loaded yet, so rides cannot be checked. "
            "Import one with: python -m app.ingest cta",
            status=503,
        )
    conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn
