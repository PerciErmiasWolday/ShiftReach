"""A tiny made-up transit network. Small enough to check every expected answer by hand.

Weekday "Demo Line" trains, Riverside Works -> Loop Plaza (+20 min) -> Maple Terrace (+40 min):
    05:00  22:00  22:30  23:10  23:40  24:15  25:30 (1:30 AM next day, the last train)
Route 20 express bus, Riverside Works -> Maple Terrace: leaves 23:20, arrives 23:45.
    It leaves after the 23:10 train and still arrives before it (23:50).
Saturday trains: 22:00, 23:00.  Sunday trains: 21:00.
Route 30 bus, Loop Plaza -> Hilltop (+15 min): leaves 22:55, 23:32, 24:01.
    From Riverside Works you change at Loop Plaza. The 22:30 train gives 5 minutes to change, the
    23:10 train exactly the 2 minutes required, and the 23:40 train one minute too few.
Step-free access: everywhere except Harbor Gate. Island Dock does not say. The bus that leaves for
    Hilltop at 23:32 is an old one with steps.
Friday 1 January 2027 is a holiday: weekday service is removed, Sunday service added.
"""

import zipfile
from pathlib import Path

WORK, HOME, PLAZA = "station:W", "station:H", "stop:0501"
MAIN_FIRST, OAK_FIFTH = "stop:0301", "stop:0401"
HARBOR, PARK, DOCK = "stop:0601", "stop:0701", "stop:0801"
UNSERVED = "stop:0901"
HILLTOP = "stop:0951"

_FILES = {
    "agency.txt": """agency_id,agency_name,agency_url,agency_timezone
D,Synthetic Demo Transit,https://example.com,America/Chicago
""",
    "stops.txt": """stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding
W,Riverside Works,41.8800,-87.6300,1,,1
0101,Riverside Works (outbound),41.8800,-87.6300,0,W,
0102,Riverside Works (inbound),41.8801,-87.6301,0,W,
H,Maple Terrace,41.9500,-87.6500,1,,1
0201,Maple Terrace (outbound),41.9500,-87.6500,0,H,
0202,Maple Terrace (inbound),41.9501,-87.6501,0,H,
0301,Main & 1st,41.9000,-87.6400,0,,1
0401,Oak & 5th,41.9100,-87.6400,0,,1
0402,5th & Oak,41.9101,-87.6401,0,,1
0501,Loop Plaza,41.9200,-87.6400,0,,1
0601,Harbor Gate,41.9300,-87.6000,0,,2
0701,Express Park,41.9400,-87.6100,0,,1
0801,Island Dock,41.9600,-87.6200,0,,
0901,Quiet Corner,41.9900,-87.7000,0,,1
0951,Hilltop,41.9700,-87.6700,0,,1
""",
    "routes.txt": """route_id,route_short_name,route_long_name,route_type,route_color,route_text_color
R1,,Demo Line,1,2e5b47,ffffff
10,10,Demo Loop,3,565a5c,ffffff
20,20,Demo Express,3,565a5c,ffffff
30,30,Demo Crosstown,3,565a5c,ffffff
""",
    "calendar.txt": """service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WK,1,1,1,1,1,0,0,20261201,20271231
SA,0,0,0,0,0,1,0,20261201,20271231
SU,0,0,0,0,0,0,1,20261201,20271231
""",
    "calendar_dates.txt": """service_id,date,exception_type
WK,20270101,2
SU,20270101,1
""",
}

_TRAINS = {
    "WK": ["05:00", "22:00", "22:30", "23:10", "23:40", "24:15", "25:30"],
    "SA": ["22:00", "23:00"],
    "SU": ["21:00"],
}


def _plus(clock: str, minutes: int) -> str:
    hours, mins = map(int, clock.split(":"))
    total = hours * 60 + mins + minutes
    return f"{total // 60:02d}:{total % 60:02d}:00"


def write_feed(path: Path, overrides: dict[str, str | None] | None = None) -> None:
    """Write the feed. `overrides` replaces a file's text, or drops the file when None."""
    trips = ["route_id,service_id,trip_id,trip_headsign,wheelchair_accessible"]
    times = ["trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type"]

    def trip(
        route: str, service: str, trip_id: str, calls: list[tuple[str, str, int, int]]
    ) -> None:
        trips.append(f"{route},{service},{trip_id},Demo,{2 if 'hill-23:32' in trip_id else 1}")
        for i, (stop, clock, pickup, drop) in enumerate(calls, start=1):
            times.append(f"{trip_id},{clock},{clock},{stop},{i * 10},{pickup},{drop}")

    for service, departures in _TRAINS.items():
        for t in departures:
            calls = [
                ("0101", _plus(t, 0), 0, 1),
                ("0501", _plus(t, 20), 0, 0),
                ("0201", _plus(t, 40), 1, 0),
            ]
            trip("R1", service, f"{service}-{t}", calls)
    trip("R1", "WK", "WK-back", [("0202", "22:45:00", 0, 1), ("0102", "23:25:00", 1, 0)])
    trip("20", "WK", "WK-express", [("0101", "23:20:00", 0, 1), ("0201", "23:45:00", 1, 0)])
    for t in ["22:55", "23:32", "24:01"]:
        trip("30", "WK", f"WK-hill-{t}", [
            ("0501", _plus(t, 0), 0, 1), ("0951", _plus(t, 15), 1, 0),
        ])  # fmt: skip
    # Calls at Main & 1st twice.
    trip("10", "WK", "WK-loop", [
        ("0301", "22:00:00", 0, 0), ("0401", "22:10:00", 0, 0),
        ("0301", "22:20:00", 0, 0), ("0701", "22:30:00", 0, 0),
    ])  # fmt: skip
    # Harbor Gate is drop-off only; Oak & 5th is pick-up only.
    trip("10", "WK", "WK-harbor", [
        ("0601", "22:00:00", 1, 0), ("0701", "22:05:00", 0, 0),
        ("0402", "22:15:00", 0, 1), ("0801", "22:30:00", 0, 0),
    ])  # fmt: skip

    files: dict[str, str | None] = {
        **_FILES,
        "trips.txt": "\n".join(trips) + "\n",
        "stop_times.txt": "\n".join(times) + "\n",
        **(overrides or {}),
    }
    with zipfile.ZipFile(path, "w") as archive:
        for name, text in files.items():
            if text is not None:
                archive.writestr(name, text)
