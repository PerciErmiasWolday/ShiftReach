"""HTTP layer. Validates input, calls the engine, shapes the reply. No transit logic here."""

import sqlite3
from collections.abc import Iterator
from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app import synthetic
from app.db import open_schedule
from app.errors import AppError
from app.planner.api import router as planner_router
from app.ride_home import MAX_DELAY, Analysis, Limits, analyze
from app.routing import Place, Ride, search_places

app = FastAPI(title="ShiftRun API", version="0.2.0")
app.include_router(planner_router)


def schedule() -> Iterator[sqlite3.Connection]:
    conn = open_schedule()
    try:
        yield conn
    finally:
        conn.close()


Schedule = Annotated[sqlite3.Connection, Depends(schedule)]


@app.exception_handler(AppError)
def app_error(_: Request, error: AppError) -> JSONResponse:
    return JSONResponse({"code": error.code, "message": error.message}, error.status)


@app.exception_handler(RequestValidationError)
def invalid_request(_: Request, error: RequestValidationError) -> JSONResponse:
    # Name the fields but do not echo what was typed.
    fields = [
        {"field": ".".join(map(str, e["loc"][1:])), "message": e["msg"]} for e in error.errors()
    ]
    return JSONResponse(
        {"code": "INVALID_REQUEST", "message": "Some answers need fixing.", "fields": fields}, 422
    )


class RouteOut(BaseModel):
    label: str
    name: str
    mode: Literal["bus", "train"]
    color: str
    text_color: str


class PlaceOut(BaseModel):
    place_id: str
    name: str
    is_station: bool
    routes: list[RouteOut]


class FeedOut(BaseModel):
    agency_name: str
    source_url: str
    is_synthetic: bool
    timezone: str
    retrieved_at: datetime
    valid_from: date
    valid_until: date
    is_current: bool
    route_count: int
    stop_count: int
    trip_count: int
    stop_time_count: int


class RideHomeIn(BaseModel):
    work_place_id: str = Field(max_length=80)
    home_place_id: str = Field(max_length=80)
    work_date: date
    shift_end: time
    ends_next_day: bool = False
    closing_minutes: int = Field(10, ge=0, le=120)
    walk_to_stop_minutes: int = Field(5, ge=0, le=60)
    walk_home_minutes: int = Field(5, ge=0, le=60)
    boarding_buffer_minutes: int = Field(2, ge=0, le=30)
    max_wait_minutes: int = Field(45, ge=1, le=180)
    max_commute_minutes: int = Field(90, ge=5, le=300)


class RideOut(BaseModel):
    departure: datetime
    arrival: datetime
    home_at: datetime
    from_stop: str
    to_stop: str
    headsign: str
    route: RouteOut


class ScenarioOut(BaseModel):
    delay_minutes: int
    leaves_work: datetime
    reaches_stop: datetime
    option_count: int
    ride: int | None
    wait_minutes: int | None
    total_minutes: int | None


class ProblemOut(BaseModel):
    code: str
    delay_minutes: int
    reaches_stop: datetime
    missed_departure: datetime | None
    next_departure: datetime | None
    next_wait_minutes: int | None


class RideHomeOut(BaseModel):
    status: str
    analysis_type: Literal["scheduled"] = "scheduled"
    origin: PlaceOut
    destination: PlaceOut
    shift_end: datetime
    rides: list[RideOut]
    scenarios: list[ScenarioOut]
    max_delay_minutes: int | None
    checked_delay_minutes: int = MAX_DELAY
    reached_horizon: bool
    last_ride: int | None
    rides_before_gap: int
    resumes_at_delay: int | None
    problem: ProblemOut | None
    notes: list[str]
    feed: FeedOut


def place_out(p: Place) -> PlaceOut:
    return PlaceOut.model_validate(p, from_attributes=True)


def feed_out(conn: sqlite3.Connection) -> FeedOut:
    row = dict(conn.execute("SELECT * FROM feed").fetchone())
    today = datetime.now(ZoneInfo(row["timezone"])).date().isoformat()
    return FeedOut(**row, is_current=row["valid_from"] <= today <= row["valid_until"])


def minutes(span: timedelta) -> int:
    return int(span.total_seconds() // 60)


@app.get("/api/v1/health")
def health(conn: Schedule) -> dict[str, object]:
    return {"status": "ok", "feed": feed_out(conn)}


@app.get("/api/v1/data/status")
def data_status(conn: Schedule) -> FeedOut:
    return feed_out(conn)


@app.get("/api/v1/stops/search")
def stop_search(
    conn: Schedule, q: Annotated[str, Query(min_length=2, max_length=60)]
) -> list[PlaceOut]:
    return [place_out(p) for p in search_places(conn, q)]


@app.get("/api/v1/example")
def example(conn: Schedule) -> RideHomeIn:
    """A sample question for the loaded feed. Its answer is computed like any other."""
    feed = feed_out(conn)
    tz = ZoneInfo(feed.timezone)
    day = max(datetime.now(tz).date(), feed.valid_from)
    while day.weekday() != 4:
        day += timedelta(days=1)
    work, home = CTA_EXAMPLE if not feed.is_synthetic else (synthetic.WORK, synthetic.HOME)
    return RideHomeIn(
        work_place_id=work, home_place_id=home, work_date=day, shift_end=time(1), ends_next_day=True
    )


CTA_EXAMPLE = ("station:41400", "station:40930")  # Roosevelt -> Midway


@app.post("/api/v1/shifts/ride-home")
def ride_home(conn: Schedule, body: RideHomeIn) -> RideHomeOut:
    analysis = analyze(
        conn,
        body.work_place_id,
        body.home_place_id,
        body.work_date + timedelta(days=int(body.ends_next_day)),
        body.shift_end.replace(tzinfo=None),
        Limits(
            closing_minutes=body.closing_minutes,
            walk_to_stop_minutes=body.walk_to_stop_minutes,
            walk_home_minutes=body.walk_home_minutes,
            boarding_buffer_minutes=body.boarding_buffer_minutes,
            max_wait_minutes=body.max_wait_minutes,
            max_commute_minutes=body.max_commute_minutes,
        ),
    )
    return shape(analysis, feed_out(conn))


def shape(a: Analysis, feed: FeedOut) -> RideHomeOut:
    evening = a.evening
    # The search looks 12 hours either side. Send only rides near the evening being examined.
    earliest = evening.reaches_stop(0) - timedelta(minutes=60)
    keep = [
        i
        for i, r in enumerate(a.rides)
        if earliest <= r.departure <= evening.reaches_stop(MAX_DELAY) + timedelta(hours=3)
    ]
    position = {old: new for new, old in enumerate(keep)}

    def ride_out(r: Ride) -> RideOut:
        return RideOut(
            departure=r.departure,
            arrival=r.arrival,
            home_at=evening.gets_home(r),
            from_stop=r.from_stop,
            to_stop=r.to_stop,
            headsign=r.headsign,
            route=RouteOut(**r.route),
        )

    scenarios = []
    for s in a.scenarios:
        ride = None if s.best is None else a.rides[s.best]
        scenarios.append(
            ScenarioOut(
                delay_minutes=s.delay_minutes,
                leaves_work=evening.leaves_work(s.delay_minutes),
                reaches_stop=evening.reaches_stop(s.delay_minutes),
                option_count=len(s.options),
                ride=None if s.best is None else position[s.best],
                wait_minutes=minutes(ride.departure - evening.reaches_stop(s.delay_minutes))
                if ride
                else None,
                total_minutes=minutes(
                    evening.gets_home(ride) - evening.leaves_work(s.delay_minutes)
                )
                if ride
                else None,
            )
        )
    p = a.problem
    return RideHomeOut(
        status=a.status,
        origin=place_out(a.origin),
        destination=place_out(a.destination),
        shift_end=a.shift_end,
        rides=[ride_out(a.rides[i]) for i in keep],
        scenarios=scenarios,
        max_delay_minutes=a.max_delay_minutes,
        reached_horizon=a.reached_horizon,
        last_ride=None if a.last_ride is None else position[a.last_ride],
        rides_before_gap=a.rides_before_gap,
        resumes_at_delay=a.resumes_at_delay,
        problem=None
        if p is None
        else ProblemOut(
            code=p.code,
            delay_minutes=p.delay_minutes,
            reaches_stop=p.reaches_stop,
            missed_departure=p.missed.departure if p.missed else None,
            next_departure=p.next.departure if p.next else None,
            next_wait_minutes=minutes(p.next.departure - p.reaches_stop) if p.next else None,
        ),
        notes=a.notes,
        feed=feed,
    )
