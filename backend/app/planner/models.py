"""What the user tells us. The browser stores exactly this shape and sends it for analysis."""

from datetime import date, datetime, time
from decimal import Decimal
from typing import Annotated, Literal, Self
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field, field_validator, model_validator

Id = Annotated[str, Field(min_length=1, max_length=64)]
Name = Annotated[str, Field(min_length=1, max_length=120)]
Minutes = Annotated[int, Field(ge=0, le=240)]
Money = Annotated[Decimal, Field(ge=0, le=10_000, max_digits=9, decimal_places=4)]

# Named so that a field called "date" does not hide the type.
Date = date

Kind = Literal["shift", "class", "exam", "appointment", "study", "personal"]


class PayRate(BaseModel):
    """An hourly rate that applies from a date onwards. No date means "from the beginning"."""

    hourly: Money
    effective_from: date | None = None


class Role(BaseModel):
    id: Id
    name: Name
    rates: list[PayRate] = Field(default=[], max_length=50)
    break_minutes: Minutes = 0  # unpaid
    preparation_minutes: Minutes = 0
    closing_minutes: Minutes = 0


class PayPeriod(BaseModel):
    every: Literal["week", "two_weeks", "half_month", "month"]
    starts: Date = Date(2024, 1, 1)  # the first day of any period; unused for (half) months


class Employer(BaseModel):
    id: Id
    name: Name
    color: str = Field(max_length=20)
    location_id: Id | None = None
    roles: list[Role] = Field(min_length=1, max_length=20)
    pay_period: PayPeriod | None = None


class Location(BaseModel):
    id: Id
    name: Name
    # The transit stop to use for this place, and the walk between the two.
    place_id: str | None = Field(None, max_length=80)
    walk_minutes: int = Field(5, ge=0, le=60)


Way = Literal["walk", "bike", "car", "shared_ride"]


class TravelTime(BaseModel):
    """The user's own estimate, used instead of the transit schedule.

    It counts in both directions unless the reverse is also given.
    """

    from_id: Id
    to_id: Id
    minutes: int = Field(ge=0, le=600)
    way: Way | None = None  # how; None when the user has not said
    cost: Money | None = None  # of one trip, such as a shared ride; None means free


class Repeat(BaseModel):
    weekdays: list[Annotated[int, Field(ge=0, le=6)]] = Field(min_length=1, max_length=7)  # 0 = Mon
    until: date | None = None


class CalendarSource(BaseModel):
    """What an imported event said when it was last accepted. The user's own edits live in the
    commitment itself, so comparing the two shows who changed what."""

    calendar_id: str = Field(min_length=1, max_length=300)
    uid: str = Field(max_length=1100)
    instance: str = Field("", max_length=40)  # original start of one repeat of a series
    title: str = Field(max_length=300)
    location: str = Field("", max_length=300)
    date: Date
    start: time
    end: time


class Rule(BaseModel):
    """What the user said events with a certain title are. The first rule that fits is used."""

    match: Literal["is", "contains", "all"]
    text: str = Field("", max_length=300)
    skip: bool = False
    kind: Kind = "shift"
    employer_id: Id | None = None
    role_id: Id | None = None
    location_id: Id | None = None
    online: bool = False
    protected: bool = False
    status: Literal["confirmed", "optional", "requested"] = "confirmed"


class Calendar(BaseModel):
    id: str = Field(min_length=1, max_length=300)
    name: str = Field(min_length=1, max_length=300)
    rules: list[Rule] = Field(default=[], max_length=200)
    declined: list[str] = Field(default=[], max_length=5000)  # events the user left out
    imported_at: datetime | None = None
    # For calendars that are checked again and again. Nothing is applied unasked unless "auto".
    updates: Literal["review", "auto"] = "review"
    where: Literal["browser", "server"] = "browser"  # who reads it


class Commitment(BaseModel):
    id: Id
    kind: Kind
    title: str = Field("", max_length=120)
    date: Date
    start: time
    end: time  # at or before `start` means the next day
    location_id: Id | None = None
    online: bool = False  # can be attended from anywhere, so it needs no travel
    protected: bool = False
    # Shifts only
    employer_id: Id | None = None
    role_id: Id | None = None
    status: Literal["confirmed", "optional", "requested"] = "confirmed"
    hourly_override: Money | None = None
    break_minutes: Minutes | None = None  # None: use the role's usual value
    preparation_minutes: Minutes | None = None
    closing_minutes: Minutes | None = None
    # Weekly repetition
    repeat: Repeat | None = None
    skip_dates: list[Date] = Field(default=[], max_length=400)
    notes: str = Field("", max_length=2000)
    source: CalendarSource | None = None

    @model_validator(mode="after")
    def check(self) -> Self:
        if self.start == self.end:
            raise ValueError("start and end are the same time")
        if self.kind == "shift" and not (self.employer_id and self.role_id):
            raise ValueError("a shift needs an employer and a role")
        return self


class Record(BaseModel):
    """What really happened on one shift. The planned times and the rate are copied here, so later
    edits to the plan never rewrite history."""

    id: Id
    commitment_id: Id
    employer_id: Id
    date: Date
    planned_minutes: int = Field(ge=0, le=1440)  # paid
    planned_break: int = Field(0, ge=0, le=240)
    hourly: Money | None = None
    worked: bool = True
    start: time
    end: time
    break_minutes: Minutes = 0
    extra_minutes: Minutes = 0  # paid time outside the shift, such as training

    @model_validator(mode="after")
    def check(self) -> Self:
        if self.start == self.end:
            raise ValueError("start and end are the same time")
        return self


class Paycheck(BaseModel):
    """What the employer reported, typed in from a pay stub."""

    id: Id
    employer_id: Id
    first: Date
    last: Date
    minutes: int | None = Field(None, ge=0, le=60_000)
    gross: Annotated[Decimal, Field(ge=0, le=1_000_000, decimal_places=2)] | None = None

    @model_validator(mode="after")
    def check(self) -> Self:
        if not 0 <= (self.last - self.first).days <= 62:
            raise ValueError("a pay period is at most two months")
        return self


class Goal(BaseModel):
    id: Id
    period: Literal["week", "month", "pay_period"]
    amount: Annotated[Decimal, Field(gt=0, le=1_000_000, decimal_places=2)]
    employer_id: Id | None = None  # whose pay period
    after_travel: bool = False


class Settings(BaseModel):
    timezone: str = "America/Chicago"
    currency: str = Field("USD", pattern=r"^[A-Z]{3}$")
    home_location_id: Id | None = None
    # Being less early than this is worth a warning.
    buffer_minutes: Minutes = 10
    max_transfers: int = Field(2, ge=0, le=3)
    step_free: bool = False  # only stops and vehicles the agency marks as wheelchair accessible
    fare: Money | None = None  # what one bus or train trip costs the user
    max_week_minutes: int | None = Field(None, ge=0, le=10_080)
    min_rest_minutes: int | None = Field(None, ge=0, le=1440)  # between shifts on different days

    @field_validator("timezone")
    @classmethod
    def known_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as error:
            raise ValueError("unknown time zone") from error
        return value


class Plan(BaseModel):
    settings: Settings = Settings()
    employers: list[Employer] = Field(default=[], max_length=50)
    locations: list[Location] = Field(default=[], max_length=100)
    travel_times: list[TravelTime] = Field(default=[], max_length=5000)
    commitments: list[Commitment] = Field(default=[], max_length=2000)
    calendars: list[Calendar] = Field(default=[], max_length=50)
    records: list[Record] = Field(default=[], max_length=2000)
    paychecks: list[Paycheck] = Field(default=[], max_length=500)
    goals: list[Goal] = Field(default=[], max_length=20)

    @model_validator(mode="after")
    def references_exist(self) -> Self:
        for ids in (
            [c.id for c in self.commitments],
            [e.id for e in self.employers],
            [p.id for p in self.locations],
            [c.id for c in self.calendars],
        ):
            if len(ids) != len(set(ids)):
                raise ValueError("two entries share an id")
        places = {p.id for p in self.locations}
        roles = {(e.id, r.id) for e in self.employers for r in e.roles}
        used = [e.location_id for e in self.employers] + [c.location_id for c in self.commitments]
        rules = [r for c in self.calendars for r in c.rules if not r.skip]
        used += [r.location_id for r in rules]
        used += [i for t in self.travel_times for i in (t.from_id, t.to_id)]
        used.append(self.settings.home_location_id)
        if any(place is not None and place not in places for place in used):
            raise ValueError("a place is used but not defined")
        for c in self.commitments:
            if c.kind == "shift" and (c.employer_id, c.role_id) not in roles:
                raise ValueError("a shift uses a job that is not defined")
        jobs = {e.id for e in self.employers}
        named: list[str | None] = [r.employer_id for r in self.records]
        named += [p.employer_id for p in self.paychecks]
        named += [g.employer_id for g in self.goals if g.period == "pay_period"]
        if any(job not in jobs for job in named):
            raise ValueError("a record uses a job that is not defined")
        for r in rules:
            if r.kind == "shift" and (r.employer_id, r.role_id) not in roles:
                raise ValueError("an import rule uses a job that is not defined")
        return self
