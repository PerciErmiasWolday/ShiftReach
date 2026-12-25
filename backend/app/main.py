"""HTTP layer. Validates input, calls the engine, shapes the reply. No transit logic here."""

import logging
import os
import sqlite3
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, closing, suppress
from datetime import date, datetime, time, timedelta
from pathlib import Path
from threading import Event, Thread
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.middleware.gzip import GZipMiddleware

from app import VERSION, synthetic
from app.db import active_db_path, open_schedule
from app.errors import AppError
from app.freshness import Concern, concerns, read_note
from app.gtfs_time import local_instant
from app.importer.api import router as import_router
from app.journeys import Router
from app.limits import Limits as RequestLimits
from app.limits import from_environment
from app.planner.api import router as planner_router
from app.planner.choices import router as choices_router
from app.ride_home import MAX_DELAY, Analysis, Limits, analyze, legs_of
from app.routing import Place, Ride, get_place, search_places
from app.schemas import LegOut, RouteOut
from app.sync.api import router as sync_router
from app.sync.api import running as sync_running
from app.timetable import warm_up
from app.web import Guard, SinglePageApp

# Named so that a field called "date" does not hide the type.
Date = date


logger = logging.getLogger("uvicorn.error")
CHECK_FOR_NEW_SCHEDULE = 60  # seconds


def load_timetables() -> None:
    # Without a schedule there is nothing to load; requests explain that themselves.
    with suppress(AppError), closing(open_schedule()) as conn:
        warm_up(conn)


def keep_timetables_loaded(stop: Event) -> None:
    """Load the schedule now, and again whenever an import replaces the file."""
    loaded = None
    while True:
        path = active_db_path()
        version = path.stat().st_mtime_ns if path.exists() else None
        if version != loaded:
            loaded = version
            try:
                load_timetables()
            except (sqlite3.Error, OSError):
                logger.exception("The schedule could not be loaded ahead of time.")
        if stop.wait(CHECK_FOR_NEW_SCHEDULE):
            return


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Load timetables in the background, so the server answers at once and is soon fast."""
    stop = Event()
    Thread(target=keep_timetables_loaded, args=(stop,), daemon=True).start()
    sync = sync_running()
    if sync:
        sync.start()
    yield
    stop.set()
    if sync:
        sync.stop()


# The interactive API pages are for development. They load scripts from another site.
WEB_DIR = os.environ.get("SHIFTREACH_WEB_DIR")
app = FastAPI(
    title="ShiftRun API",
    version=VERSION,
    lifespan=lifespan,
    docs_url=None if WEB_DIR else "/docs",
    redoc_url=None,
    openapi_url=None if WEB_DIR else "/openapi.json",
)
app.add_middleware(GZipMiddleware, minimum_size=1000)
# Pages and API share one address, so no other site is given access and there are no CORS headers.
app.add_middleware(RequestLimits, **from_environment())
app.add_middleware(Guard)  # added last, so it runs first
app.include_router(planner_router)
app.include_router(choices_router)
app.include_router(import_router)
app.include_router(sync_router)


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


PLAN_PARTS = {
    "settings": ("A setting", "Settings"),
    "employers": ("A job", "Jobs"),
    "locations": ("A place", "Jobs"),
    "travel_times": ("A travel time", "Jobs"),
    "commitments": ("Something in your schedule", "Schedule"),
    "calendars": ("A calendar", "Settings"),
    "records": ("A record of hours worked", "Earnings, Hours worked"),
    "paychecks": ("A pay stub", "Earnings, Hours worked"),
    "goals": ("A goal", "Earnings"),
}


@app.exception_handler(RequestValidationError)
def invalid_request(_: Request, error: RequestValidationError) -> JSONResponse:
    # Name the fields but do not echo what was typed.
    fields = [
        {"field": ".".join(map(str, e["loc"][1:])), "message": e["msg"]} for e in error.errors()
    ]
    # The forms prevent this. If something slips through, say where, or every page seems broken.
    where = next(
        (e["loc"][2] for e in error.errors() if e["loc"][1:2] == ("plan",) and e["loc"][2:]), ""
    )
    thing, page = PLAN_PARTS.get(str(where), ("", ""))
    message = (
        f"{thing} has an answer that cannot be used. Change or delete it under {page}."
        if thing
        else "Some answers need fixing."
    )
    return JSONResponse({"code": "INVALID_REQUEST", "message": message, "fields": fields}, 422)


@app.exception_handler(Exception)
def unexpected(_: Request, __: Exception) -> JSONResponse:
    # The server log gets the traceback. The reader gets a sentence and no internals.
    return JSONResponse(
        {"code": "INTERNAL", "message": "Something went wrong on our side. Nothing was changed."},
        500,
    )


class PlaceOut(BaseModel):
    place_id: str
    name: str
    is_station: bool
    routes: list[RouteOut]
    step_free: Literal["yes", "partly", "no", "unknown"]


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
    max_transfers: int = Field(0, ge=0, le=3)
    step_free: bool = False


class RideOut(BaseModel):
    departure: datetime
    arrival: datetime
    home_at: datetime
    from_stop: str
    to_stop: str
    headsign: str
    route: RouteOut
    legs: list[LegOut]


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


class HealthOut(BaseModel):
    status: Literal["ok", "attention"]
    version: str
    concerns: list[Concern]
    feed: FeedOut


@app.get("/api/v1/health/live")
def live() -> dict[str, str]:
    """The process is up. Planning works without a schedule, so this does not look at it."""
    return {"status": "ok", "version": VERSION}


@app.get("/api/v1/health")
def health(conn: Schedule) -> HealthOut:
    """For a person or an outside monitor. No schedule is a 503; "attention" says what is wrong."""
    feed = feed_out(conn)
    found = concerns(feed.model_dump(), datetime.now(ZoneInfo(feed.timezone)).date(), read_note())
    return HealthOut(
        status="attention" if found else "ok", version=VERSION, concerns=found, feed=feed
    )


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


class JourneySearchIn(BaseModel):
    from_place_id: str = Field(max_length=80)
    to_place_id: str = Field(max_length=80)
    date: Date
    time: time
    arrive_by: bool = False  # otherwise the time is when to leave
    max_transfers: int = Field(2, ge=0, le=3)
    step_free: bool = False


class JourneyOut(BaseModel):
    departure: datetime
    arrival: datetime
    transfers: int
    legs: list[LegOut]


class JourneySearchOut(BaseModel):
    origin: PlaceOut
    destination: PlaceOut
    journeys: list[JourneyOut]  # fewest changes first


@app.post("/api/v1/journeys/search")
def journey_search(conn: Schedule, body: JourneySearchIn) -> JourneySearchOut:
    if body.from_place_id == body.to_place_id:
        raise AppError("INVALID_LOCATION", "Those are the same stop. Choose two stops.")
    origin, destination = get_place(conn, body.from_place_id), get_place(conn, body.to_place_id)
    feed = feed_out(conn)
    if not feed.valid_from <= body.date <= feed.valid_until:
        raise AppError(
            "OUTSIDE_DATA_COVERAGE",
            f"The loaded schedule covers {feed.valid_from} to {feed.valid_until}.",
        )
    try:
        when = local_instant(body.date, body.time.replace(tzinfo=None), ZoneInfo(feed.timezone))
    except ValueError as error:
        raise AppError("INVALID_TIME", str(error)) from error
    router = Router(conn, body.max_transfers, step_free=body.step_free)
    search = router.arrive_by if body.arrive_by else router.depart_after
    return JourneySearchOut(
        origin=place_out(origin),
        destination=place_out(destination),
        journeys=[
            JourneyOut(
                departure=j.departure,
                arrival=j.arrival,
                transfers=max(0, j.rides - 1),
                legs=[LegOut.model_validate(leg, from_attributes=True) for leg in j.legs],
            )
            for j in search(origin.place_id, destination.place_id, when)
        ],
    )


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
        body.max_transfers,
        step_free=body.step_free,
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
            route=RouteOut.model_validate(r.route),
            legs=[LegOut.model_validate(leg, from_attributes=True) for leg in legs_of(r)],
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


# Last, so that it never hides an API route. In development Vite serves the pages instead.
if WEB_DIR:
    app.mount("/", SinglePageApp(directory=Path(WEB_DIR)))
