"""The demo's transit network. Everything in it is made up: lines, stops, streets and times.

Written as an ordinary GTFS feed and imported by the real importer, so the router treats it like any
other city. It is always marked as synthetic, which makes the pages say so.

    Lantern Line   Hilltop - Maple Terrace - Orchard Park - Quarry Street - Loop Plaza
                   - Riverside Works - College Green - Fieldhouse
    Ferry Line     Harbor Gate - Bookbinder Row - Loop Plaza - Island Dock
    Bus 12         Maple Terrace - Vine Street - Bookbinder Row
"""

import csv
import io
from collections.abc import Iterable, Iterator
from pathlib import Path

from app.synthetic import write_feed

# id, name, latitude, longitude, wheelchair_boarding (1 yes, 2 no).
# W and H are where the app's own example ride starts and ends.
STATIONS = {
    "HILL": ("Hilltop", 41.99, -87.70, 1),
    "H": ("Maple Terrace", 41.97, -87.69, 1),
    "ORCH": ("Orchard Park", 41.95, -87.68, 1),
    "QUAR": ("Quarry Street", 41.93, -87.67, 2),
    "PLAZA": ("Loop Plaza", 41.91, -87.66, 1),
    "W": ("Riverside Works", 41.89, -87.65, 1),
    "COLL": ("College Green", 41.87, -87.65, 1),
    "FIELD": ("Fieldhouse", 41.85, -87.65, 1),
    "HARB": ("Harbor Gate", 41.95, -87.60, 2),
    "BOOK": ("Bookbinder Row", 41.93, -87.63, 1),
    "DOCK": ("Island Dock", 41.90, -87.70, 1),
}
BUS_STOPS = {
    "maple": ("Maple Terrace & Vine", 41.9712, -87.6912),
    "vine": ("Vine Street & Mill", 41.95, -87.65),
    "book": ("Bookbinder Row & Vine", 41.9312, -87.6312),
}
# route: (kind, color, [(stop, minutes since the first stop)])
LINES = {
    "Lantern Line": (
        1, "7A3B69",
        [("HILL", 0), ("H", 3), ("ORCH", 7), ("QUAR", 11), ("PLAZA", 16), ("W", 20), ("COLL", 24),
         ("FIELD", 28)],
    ),
    "Ferry Line": (1, "1F6F78", [("HARB", 0), ("BOOK", 6), ("PLAZA", 13), ("DOCK", 20)]),
    "12": (3, "565A5C", [("maple", 0), ("vine", 11), ("book", 22)]),
}  # fmt: skip
# From, until (minutes after midnight) and minutes between departures.
HOURS = {
    ("Lantern Line", "weekday"): [(300, 360, 15), (360, 600, 7), (600, 900, 10), (900, 1140, 7),
                                  (1140, 1380, 12), (1380, 1531, 30)],
    ("Lantern Line", "weekend"): [(330, 1380, 12), (1380, 1531, 30)],
    ("Ferry Line", "weekday"): [(330, 1140, 10), (1140, 1441, 20)],
    ("Ferry Line", "weekend"): [(390, 1441, 15)],
    ("12", "weekday"): [(360, 1261, 20)],
    ("12", "weekend"): [(480, 1201, 30)],
}  # fmt: skip


def _text(rows: Iterable[Iterable[object]]) -> str:
    out = io.StringIO()
    csv.writer(out, lineterminator="\n").writerows(rows)
    return out.getvalue()


def _clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}:00"


def _departures(line: str, days: str) -> Iterator[int]:
    for start, end, every in HOURS[line, days]:
        yield from range(start, end, every)


def write_network(path: Path) -> None:
    stops: list[tuple[object, ...]] = [
        ("stop_id", "stop_name", "stop_lat", "stop_lon", "location_type", "parent_station",
         "wheelchair_boarding")
    ]  # fmt: skip
    for key, (name, lat, lon, step_free) in STATIONS.items():
        stops.append((key, name, lat, lon, 1, "", step_free))
        for line, (_, _, calls) in LINES.items():
            if key in dict(calls):
                for way in "ab":
                    stops.append((f"{key}-{line[0]}{way}", name, lat, lon, 0, key, step_free))
    for key, (name, lat, lon) in BUS_STOPS.items():
        for way, off in (("a", 0.0), ("b", 0.0002)):
            stops.append((f"{key}-1{way}", name, lat + off, lon, 0, "", 1))

    trips: list[tuple[object, ...]] = [
        ("route_id", "service_id", "trip_id", "trip_headsign", "wheelchair_accessible")
    ]
    times: list[tuple[object, ...]] = [
        ("trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence")
    ]
    names = {**{k: v[0] for k, v in STATIONS.items()}, **{k: v[0] for k, v in BUS_STOPS.items()}}
    for line, days in HOURS:
        there = LINES[line][2]
        length = there[-1][1]
        back = [(stop, length - at) for stop, at in reversed(there)]
        for way, calls in (("a", there), ("b", back)):
            for start in _departures(line, days):
                trip = f"{line}-{days}-{way}-{start}"
                trips.append((line, days, trip, names[calls[-1][0]], 1))
                for i, (stop, at) in enumerate(calls):
                    clock = _clock(start + at)
                    times.append((trip, clock, clock, f"{stop}-{line[0]}{way}", i))

    routes: list[tuple[object, ...]] = [
        ("route_id", "route_short_name", "route_long_name", "route_type", "route_color",
         "route_text_color")
    ]  # fmt: skip
    for line, (kind, color, _) in LINES.items():
        bus = kind == 3
        routes.append((line, line if bus else "", "Vine" if bus else line, kind, color, "ffffff"))

    write_feed(
        path,
        {
            "agency.txt": "agency_id,agency_name,agency_url,agency_timezone\n"
            "D,Made-up Demo Transit,https://example.com,America/Chicago\n",
            "stops.txt": _text(stops),
            "routes.txt": _text(routes),
            "trips.txt": _text(trips),
            "stop_times.txt": _text(times),
            # Made up, so it can run for as long as the demo is online.
            "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,"
            "start_date,end_date\n"
            "weekday,1,1,1,1,1,0,0,20260101,20361231\n"
            "weekend,0,0,0,0,0,1,1,20260101,20361231\n",
            "calendar_dates.txt": None,
        },
    )
