"""Import a GTFS Schedule zip into a fresh SQLite file, validate it, then activate it.

python -m app.ingest cta               download and import the official CTA feed
python -m app.ingest file path.zip     import a zip you already have
python -m app.ingest synthetic         import the made-up demo network (always labelled)
python -m app.ingest refresh           import the CTA feed only if a newer one is out
python -m app.ingest refresh --every 24    the same, again and again, for a server
"""

import argparse
import csv
import hashlib
import io
import json
import math
import os
import sqlite3
import sys
import tempfile
import time
import zipfile
from array import array
from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator
from contextlib import closing
from datetime import UTC, date, datetime
from email.utils import parsedate_to_datetime
from itertools import groupby, islice
from operator import itemgetter
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from app import db
from app.errors import AppError
from app.freshness import write_note
from app.gtfs_time import parse_gtfs_time
from app.labels import route_badge, search_words

CTA_URL = "https://www.transitchicago.com/downloads/sch_data/google_transit.zip"
MAX_ZIP_BYTES = 500_000_000
MAX_UNCOMPRESSED_BYTES = 4_000_000_000
BATCH = 50_000
SAME_PLACE_METRES = 300
WALK_METRES = 400  # how far apart two stops can be and still count as a change on foot
# Streets are not straight lines, so walk 1.3 times the distance, at an unhurried 1.2 m/s.
WALK_SECONDS_PER_METRE = 1.3 / 1.2
# Feeds often give every platform in a station the same coordinates. Stairs still take time.
PLATFORM_CHANGE_SECONDS = 120

REQUIRED = {
    "agency.txt": {"agency_name", "agency_timezone"},
    "stops.txt": {"stop_id"},
    "routes.txt": {"route_id", "route_type"},
    "trips.txt": {"route_id", "service_id", "trip_id"},
    "stop_times.txt": {"trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time"},
}
DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


class FeedError(Exception):
    """The feed cannot be trusted, so it must not be activated."""


def import_feed(
    zip_path: Path, source_url: str, *, synthetic: bool, target: Path,
    check: Callable[[sqlite3.Connection], None] = lambda _: None,
) -> None:  # fmt: skip
    """`check` sees the finished file before it goes live and may refuse it with a FeedError."""
    target.parent.mkdir(parents=True, exist_ok=True)
    staging = target.with_suffix(".staging")
    staging.unlink(missing_ok=True)
    try:
        conn = sqlite3.connect(staging)
        try:
            # Safe to switch off crash protection: a half-written staging file is thrown away.
            conn.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;")
            conn.executescript(db.SCHEMA)
            conn.execute(f"PRAGMA user_version = {db.SCHEMA_VERSION}")
            with zipfile.ZipFile(zip_path) as archive:
                _load(conn, archive, zip_path, source_url, synthetic)
            conn.commit()
            check(conn)
        finally:
            conn.close()
        os.replace(staging, target)
    except (zipfile.BadZipFile, sqlite3.IntegrityError, UnicodeDecodeError) as error:
        raise FeedError(str(error)) from error
    finally:
        staging.unlink(missing_ok=True)


def _load(
    conn: sqlite3.Connection,
    archive: zipfile.ZipFile,
    zip_path: Path,
    source_url: str,
    synthetic: bool,
) -> None:
    names = set(archive.namelist())
    if sum(info.file_size for info in archive.infolist()) > MAX_UNCOMPRESSED_BYTES:
        raise FeedError("The archive expands to more data than allowed.")
    if missing := REQUIRED.keys() - names:
        raise FeedError(f"Missing required files: {sorted(missing)}")
    if not names & {"calendar.txt", "calendar_dates.txt"}:
        raise FeedError("The feed has neither calendar.txt nor calendar_dates.txt.")
    # Headway-based trips have no fixed departure times. Importing them as if they did would
    # produce wrong answers, so refuse until the engine supports them.
    if any(True for _ in _rows(archive, "frequencies.txt")):
        raise FeedError("The feed uses frequencies.txt, which is not supported yet.")

    agency = next(_rows(archive, "agency.txt"), None)
    if agency is None:
        raise FeedError("agency.txt is empty.")
    ZoneInfo(agency["agency_timezone"])  # Fails now rather than on the first request.

    conn.executemany(
        "INSERT INTO routes VALUES (?, ?, ?, ?, ?, ?)",
        (
            (
                r["route_id"],
                r.get("route_short_name") or "",
                r.get("route_long_name") or "",
                int(r["route_type"]),
                r.get("route_color") or "565a5c",
                r.get("route_text_color") or "ffffff",
            )
            for r in _rows(archive, "routes.txt")
        ),
    )
    services = _load_calendars(conn, archive)
    stop_keys = _load_stops(conn, archive)
    trip_keys = _load_trips(conn, archive, services)
    _load_stop_times(conn, archive, stop_keys, trip_keys)
    conn.executescript(db.INDEXES)
    _pack_timetable(conn)
    _load_walks(conn, archive, stop_keys)
    _describe_places(conn)

    valid_from, valid_until = conn.execute(
        """SELECT min(d), max(d) FROM (
               SELECT start_date AS d FROM service_calendars
               UNION SELECT end_date FROM service_calendars
               UNION SELECT service_date FROM calendar_exceptions WHERE exception_type = 1)"""
    ).fetchone()
    if valid_from is None:
        raise FeedError("The feed has no service dates.")
    if conn.execute("PRAGMA foreign_key_check").fetchone():
        raise FeedError("Some records refer to routes, trips or stops that do not exist.")

    def count(table: str) -> int:
        return int(conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0])

    with zip_path.open("rb") as file:
        sha256 = hashlib.file_digest(file, "sha256").hexdigest()
    conn.execute(
        "INSERT INTO feed VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            source_url,
            int(synthetic),
            sha256,
            datetime.now(UTC).isoformat(timespec="seconds"),
            agency["agency_timezone"],
            agency["agency_name"],
            valid_from,
            valid_until,
            conn.execute("SELECT max(departure_seconds) FROM stop_times").fetchone()[0],
            count("routes"),
            count("stops"),
            count("trips"),
            count("stop_times"),
        ),
    )
    conn.executescript("ANALYZE;")


def _rows(archive: zipfile.ZipFile, name: str) -> Iterator[dict[str, str]]:
    """Stream one CSV. Optional files that are absent simply yield nothing."""
    if name not in archive.namelist():
        return
    with archive.open(name) as raw:
        reader = csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))
        columns = {c.strip() for c in reader.fieldnames or []}
        if missing := REQUIRED.get(name, set()) - columns:
            raise FeedError(f"{name} is missing required columns: {sorted(missing)}")
        yield from reader


def _iso(gtfs_date: str) -> str:
    try:
        return datetime.strptime(gtfs_date, "%Y%m%d").date().isoformat()
    except ValueError as error:
        raise FeedError(f"Invalid date {gtfs_date!r}") from error


def _load_calendars(conn: sqlite3.Connection, archive: zipfile.ZipFile) -> set[str]:
    conn.executemany(
        f"INSERT INTO service_calendars VALUES ({','.join('?' * 10)})",
        (
            (
                r["service_id"],
                *(int(r[d]) for d in DAYS),
                _iso(r["start_date"]),
                _iso(r["end_date"]),
            )
            for r in _rows(archive, "calendar.txt")
        ),
    )
    conn.executemany(
        "INSERT INTO calendar_exceptions VALUES (?, ?, ?)",
        (
            (_iso(r["date"]), r["service_id"], int(r["exception_type"]))
            for r in _rows(archive, "calendar_dates.txt")
        ),
    )
    return {
        row[0]
        for row in conn.execute(
            "SELECT service_id FROM service_calendars "
            "UNION SELECT service_id FROM calendar_exceptions"
        )
    }


STEP_FREE = {"1": 1, "2": 0}  # GTFS also has 0 and blank, both meaning "no information"


def _load_stops(conn: sqlite3.Connection, archive: zipfile.ZipFile) -> dict[str, int]:
    # location_type 0 (or blank) is a place you can board; 1 is a station that contains them.
    boardable: list[dict[str, str]] = []
    stations: dict[str, dict[str, str]] = {}
    for row in _rows(archive, "stops.txt"):
        kind = row.get("location_type") or "0"
        if kind == "1":
            stations[row["stop_id"]] = row
        elif kind == "0":
            boardable.append(row)

    places: dict[str, tuple[str, str, int, float, float]] = {}
    clusters: dict[tuple[str, ...], list[str]] = defaultdict(list)
    stop_rows = []
    for key, row in enumerate(boardable, start=1):
        lat, lon = float(row["stop_lat"]), float(row["stop_lon"])
        parent = row.get("parent_station") or ""
        if parent:
            if parent not in stations:
                raise FeedError(f"Stop {row['stop_id']} refers to unknown station {parent}.")
            station = stations[parent]
            place_id = f"station:{parent}"
            places[place_id] = (
                place_id,
                station["stop_name"],
                1,
                float(station["stop_lat"]),
                float(station["stop_lon"]),
            )
        else:
            # "Oak & 5th" and "5th & Oak" are the same corner.
            corner = tuple(sorted(row["stop_name"].lower().split(" & ")))
            near = (
                p
                for p in clusters[corner]
                if metres_between(lat, lon, places[p][3], places[p][4]) <= SAME_PLACE_METRES
            )
            place_id = next(near, "")
            if not place_id:
                place_id = f"stop:{row['stop_id']}"
                places[place_id] = (place_id, row["stop_name"], 0, lat, lon)
                clusters[corner].append(place_id)
        access = STEP_FREE.get(row.get("wheelchair_boarding") or "0")
        if access is None and parent:  # a platform that says nothing is like its station
            access = STEP_FREE.get(stations[parent].get("wheelchair_boarding") or "0")
        stop_rows.append((key, row["stop_id"], row["stop_name"], lat, lon, place_id, access))

    conn.executemany(
        "INSERT INTO places (place_id, name, is_station, latitude, longitude) "
        "VALUES (?, ?, ?, ?, ?)",
        places.values(),
    )
    conn.executemany("INSERT INTO stops VALUES (?, ?, ?, ?, ?, ?, ?)", stop_rows)
    return {row[1]: row[0] for row in stop_rows}


def metres_between(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Haversine straight-line distance. Not a walking distance."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (
        math.sin((p2 - p1) / 2) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    )
    return 2 * 6_371_000 * math.asin(math.sqrt(a))


def _load_trips(
    conn: sqlite3.Connection, archive: zipfile.ZipFile, services: set[str]
) -> dict[str, int]:
    keys: dict[str, int] = {}

    def rows() -> Iterator[tuple[int, str, str, str, str, int | None]]:
        for key, r in enumerate(_rows(archive, "trips.txt"), start=1):
            if r["service_id"] not in services:
                raise FeedError(f"Trip {r['trip_id']} uses unknown service {r['service_id']}.")
            keys[r["trip_id"]] = key
            yield (
                key,
                r["trip_id"],
                r["route_id"],
                r["service_id"],
                r.get("trip_headsign") or "",
                STEP_FREE.get(r.get("wheelchair_accessible") or "0"),
            )

    conn.executemany("INSERT INTO trips VALUES (?, ?, ?, ?, ?, ?)", rows())
    return keys


def _load_stop_times(
    conn: sqlite3.Connection,
    archive: zipfile.ZipFile,
    stop_keys: dict[str, int],
    trip_keys: dict[str, int],
) -> None:
    def rows() -> Iterator[tuple[int | None, ...]]:
        for r in _rows(archive, "stop_times.txt"):
            trip, stop = trip_keys.get(r["trip_id"]), stop_keys.get(r["stop_id"])
            if trip is None or stop is None:
                raise FeedError(
                    f"stop_times refers to unknown trip {r['trip_id']} or stop {r['stop_id']}."
                )
            try:
                # Blank times are legal at stops the agency does not time.
                arrival = parse_gtfs_time(r["arrival_time"]) if r["arrival_time"] else None
                departure = parse_gtfs_time(r["departure_time"]) if r["departure_time"] else None
            except ValueError as error:
                raise FeedError(str(error)) from error
            yield (
                trip,
                int(r["stop_sequence"]),
                stop,
                arrival,
                departure,
                int(r.get("pickup_type") or 0),
                int(r.get("drop_off_type") or 0),
            )

    for batch in _batches(rows()):
        conn.executemany("INSERT INTO stop_times VALUES (?, ?, ?, ?, ?, ?, ?)", batch)


def _pack_timetable(conn: sqlite3.Connection) -> None:
    """Group trips by the exact list of stops they make, and store their times as blobs."""
    route_of = dict(conn.execute("SELECT trip_key, route_id FROM trips"))
    patterns: dict[tuple[str, bytes, bytes, bytes], int] = {}
    # Stops without a published time are left out: we cannot say when anyone would board there.
    calls = conn.execute(
        """SELECT trip_key, stop_key, coalesce(arrival_seconds, departure_seconds),
                  coalesce(departure_seconds, arrival_seconds),
                  pickup_type NOT IN (1, 2), drop_off_type NOT IN (1, 2)
           FROM stop_times
           WHERE arrival_seconds IS NOT NULL OR departure_seconds IS NOT NULL
           ORDER BY trip_key, stop_sequence"""
    )

    def packed() -> Iterator[tuple[int, int, bytes, bytes]]:
        for trip_key, rows in groupby(calls, key=itemgetter(0)):
            _, stops, arrivals, departures, board, alight = zip(*rows, strict=True)
            signature = (
                route_of[trip_key],
                array("i", stops).tobytes(),
                bytes(board),
                bytes(alight),
            )
            pattern = patterns.setdefault(signature, len(patterns) + 1)
            yield (
                trip_key,
                pattern,
                array("i", arrivals).tobytes(),
                array("i", departures).tobytes(),
            )

    trips = list(packed())
    conn.executemany(
        "INSERT INTO patterns VALUES (?, ?, ?, ?, ?)",
        ((key, *signature) for signature, key in patterns.items()),
    )
    conn.executemany("INSERT INTO packed_trips VALUES (?, ?, ?, ?)", trips)


def _load_walks(
    conn: sqlite3.Connection, archive: zipfile.ZipFile, stop_keys: dict[str, int]
) -> None:
    """Which stops can you change between on foot, and how long does it take?

    Comparing all 11,000 stops with each other would be 60 million distances. Instead drop them
    into a grid of squares one walk wide, and compare each only with its own and adjoining squares.
    """
    stops = conn.execute("SELECT stop_key, latitude, longitude, place_id FROM stops").fetchall()
    walks: dict[tuple[int, int], int] = {}
    lat_step = WALK_METRES / 111_000
    grid: dict[tuple[int, int], list[tuple[int, float, float, str]]] = defaultdict(list)
    for key, lat, lon, place in stops:
        lon_step = lat_step / max(0.2, math.cos(math.radians(round(lat))))
        cell = (math.floor(lat / lat_step), math.floor(lon / lon_step))
        for row in range(cell[0] - 1, cell[0] + 2):
            for column in range(cell[1] - 1, cell[1] + 2):
                for other, lat2, lon2, place2 in grid.get((row, column), []):
                    metres = metres_between(lat, lon, lat2, lon2)
                    if metres <= WALK_METRES:
                        seconds = math.ceil(metres * WALK_SECONDS_PER_METRE)
                        if place == place2 and place.startswith("station:"):
                            seconds = max(seconds, PLATFORM_CHANGE_SECONDS)
                        walks[key, other] = walks[other, key] = seconds
        grid[cell].append((key, lat, lon, place))

    # The agency's own rules win. Type 2 gives a minimum time; type 3 forbids the change.
    for r in _rows(archive, "transfers.txt"):
        pair = (stop_keys.get(r["from_stop_id"]), stop_keys.get(r["to_stop_id"]))
        a, b = pair
        if a is None or b is None or a == b:
            continue  # rules between whole stations or one stop are not used yet
        if r.get("transfer_type") == "3":
            walks.pop((a, b), None)
        elif r.get("transfer_type") == "2" and r.get("min_transfer_time"):
            walks[a, b] = int(r["min_transfer_time"])
    conn.executemany("INSERT INTO walks VALUES (?, ?, ?)", ((*k, s) for k, s in walks.items()))


def _batches[T](items: Iterable[T]) -> Iterator[list[T]]:
    iterator = iter(items)
    while batch := list(islice(iterator, BATCH)):
        yield batch


def _describe_places(conn: sqlite3.Connection) -> None:
    """Record which routes serve each place: five CTA stations are all called "Western"."""
    served: dict[str, list[dict[str, str]]] = defaultdict(list)
    for r in conn.execute(
        """SELECT DISTINCT s.place_id, r.route_id, r.route_type, r.short_name, r.long_name,
                  r.color, r.text_color
           FROM (SELECT DISTINCT st.stop_key, t.route_id
                 FROM stop_times st JOIN trips t USING (trip_key)) x
           JOIN stops s USING (stop_key) JOIN routes r USING (route_id)
           ORDER BY r.route_type, length(r.short_name), r.short_name"""
    ):
        served[r[0]].append(route_badge(r[2], r[3], r[4], r[5], r[6]))
    # A place no trip serves can never be a useful answer to a search.
    conn.executemany(
        "UPDATE places SET routes = ? WHERE place_id = ?",
        ((json.dumps(routes), place) for place, routes in served.items()),
    )
    updates = []
    for place_id, name, is_station, routes in conn.execute(
        "SELECT place_id, name, is_station, routes FROM places"
    ).fetchall():
        labels = [r["label"] for r in json.loads(routes)] if is_station else []
        updates.append((search_words(" ".join([name, *labels])), place_id))
    conn.executemany("UPDATE places SET search_text = ? WHERE place_id = ?", updates)
    conn.execute(
        """UPDATE places SET step_free = (
               SELECT CASE WHEN min(coalesce(step_free, -1)) = 1 THEN 'yes'
                           WHEN max(step_free) = 1 THEN 'partly'
                           WHEN min(coalesce(step_free, -1)) = 0 THEN 'no'
                           ELSE 'unknown' END
               FROM stops WHERE stops.place_id = places.place_id)"""
    )


def download(url: str, destination: Path) -> None:
    with httpx.stream("GET", url, follow_redirects=True, timeout=60) as response:
        response.raise_for_status()
        size = 0
        with destination.open("wb") as file:
            for chunk in response.iter_bytes(1 << 20):
                size += len(chunk)
                if size > MAX_ZIP_BYTES:
                    raise FeedError("The download is larger than allowed.")
                file.write(chunk)


def active_feed(target: Path) -> dict[str, Any] | None:
    try:
        with closing(db.open_schedule(target)) as conn:
            if conn.execute("PRAGMA quick_check(1)").fetchone()[0] != "ok":
                return None
            return dict(conn.execute("SELECT * FROM feed").fetchone())
    except (AppError, sqlite3.DatabaseError):  # none yet, from an older version, or damaged
        return None


def changed_since(url: str, moment: datetime) -> bool:
    """Has the agency published again? If its server does not say, assume so."""
    response = httpx.head(url, follow_redirects=True, timeout=30)
    response.raise_for_status()
    changed = response.headers.get("last-modified")
    return changed is None or parsedate_to_datetime(changed) > moment


def refuse_surprises(old: dict[str, Any] | None) -> Callable[[sqlite3.Connection], None]:
    """Nobody watches an automatic refresh, so a feed that is valid but odd must not go live."""

    def check(conn: sqlite3.Connection) -> None:
        conn.row_factory = sqlite3.Row
        new = dict(conn.execute("SELECT * FROM feed").fetchone())
        today = datetime.now(ZoneInfo(new["timezone"])).date().isoformat()
        if not new["valid_from"] <= today <= new["valid_until"]:
            raise FeedError(f"It covers {new['valid_from']} to {new['valid_until']}, not today.")
        if old and not old["is_synthetic"] and new["trip_count"] < old["trip_count"] / 2:
            raise FeedError(
                f"It has {new['trip_count']} trips, down from {old['trip_count']}. "
                "If that is right, import it with: python -m app.ingest cta"
            )

    return check


def refresh(target: Path, url: str = CTA_URL) -> bool:
    """Import the feed if a newer one is out. Returns whether the schedule changed."""
    old = active_feed(target)
    if old and old["source_url"] == url:
        if not changed_since(url, datetime.fromisoformat(old["retrieved_at"])):
            return False
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "feed.zip"
        download(url, path)
        import_feed(path, url, synthetic=False, target=target, check=refuse_surprises(old))
    return True


def refresh_forever(target: Path, hours: float) -> None:
    while True:
        wait = hours * 3600
        now = datetime.now(UTC)
        shown, reason = now.isoformat(timespec="seconds"), ""
        try:
            print(shown, "New schedule imported." if refresh(target) else "No newer schedule.")
        # Anything at all: a feed can be broken in ways nobody thought of, and if this job died it
        # would be restarted at once and download the same broken feed again and again.
        except Exception as error:
            reason = f"{type(error).__name__}: {error}"
            print(shown, f"Refresh failed, the previous schedule is unchanged. {reason}")
            wait = min(wait, 3600)
        write_note(target.parent, now, reason)
        sys.stdout.flush()
        time.sleep(wait)


def main() -> None:
    parser = argparse.ArgumentParser(description="Import a transit schedule.")
    parser.add_argument("source", choices=["cta", "file", "synthetic", "refresh"])
    parser.add_argument("path", nargs="?", type=Path, help="zip path, for 'file'")
    parser.add_argument("--every", type=float, help="hours between checks, for 'refresh'")
    args = parser.parse_args()
    if args.source == "file" and args.path is None:
        parser.error("'file' needs a path")
    if args.every is not None and (args.source != "refresh" or args.every < 1):
        parser.error("--every goes with 'refresh' and must be at least 1")

    started = time.perf_counter()
    target = db.active_db_path()
    if args.every is not None:
        refresh_forever(target, args.every)
    try:
        if args.source == "refresh" and not refresh(target):
            print("No newer schedule. Nothing was downloaded.")
            return
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "feed.zip"
            if args.source == "cta":
                print(f"Downloading {CTA_URL} ...")
                download(CTA_URL, path)
                import_feed(path, CTA_URL, synthetic=False, target=target)
            elif args.source == "file":
                import_feed(args.path, args.path.name, synthetic=False, target=target)
            elif args.source == "synthetic":
                from app.synthetic import write_feed

                write_feed(path)
                import_feed(path, "synthetic demo network", synthetic=True, target=target)
    except (FeedError, httpx.HTTPError, OSError) as error:
        sys.exit(f"Import failed, the previous schedule is unchanged.\n{error}")

    with db.open_schedule() as conn:
        feed = dict(conn.execute("SELECT * FROM feed").fetchone())
    print(json.dumps(feed, indent=2))
    print(f"Imported in {time.perf_counter() - started:.1f}s -> {target}")
    if date.fromisoformat(feed["valid_until"]) < date.today():
        print("WARNING: this schedule has already expired.")


if __name__ == "__main__":
    main()
