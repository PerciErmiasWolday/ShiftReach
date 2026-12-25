"""Response shapes shared by the ride-home checker, journey search and planner."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class RouteOut(BaseModel):
    label: str
    name: str
    mode: Literal["bus", "train"]
    color: str
    text_color: str


class LegOut(BaseModel):
    departure: datetime
    arrival: datetime
    from_stop: str
    to_stop: str
    headsign: str
    route: RouteOut | None  # None: on foot
