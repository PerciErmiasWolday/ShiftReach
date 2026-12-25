import sqlite3
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import db, timetable
from app.main import app, load_timetables
from app.synthetic import DOCK, HILLTOP, HOME, PARK, WORK


@pytest.fixture
def client(synthetic_db: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setattr(db, "DATA_DIR", synthetic_db.parent)
    yield TestClient(app)


BODY = {
    "work_place_id": WORK, "home_place_id": HOME, "work_date": "2027-01-04",
    "shift_end": "23:00", "closing_minutes": 10, "walk_to_stop_minutes": 5,
    "walk_home_minutes": 5, "boarding_buffer_minutes": 2, "max_wait_minutes": 45,
}  # fmt: skip


def test_full_answer(client: TestClient) -> None:
    reply = client.post("/api/v1/shifts/ride-home", json=BODY)
    assert reply.status_code == 200
    data = reply.json()
    first = data["scenarios"][0]
    ride = data["rides"][first["ride"]]
    # Leaves work 23:10, at the stop 23:15, express 23:20 -> 23:45, home 23:50 (UTC is +6h).
    assert ride["departure"] == "2027-01-05T05:20:00Z"
    assert ride["home_at"] == "2027-01-05T05:50:00Z"
    assert (first["wait_minutes"], first["total_minutes"]) == (5, 40)
    # Last ride before the gap is 00:15; 00:15 - 2 - 5 - 23:10 = 58 minutes.
    assert data["max_delay_minutes"] == 58
    assert data["rides"][data["last_ride"]]["departure"] == "2027-01-05T06:15:00Z"
    assert data["feed"]["is_synthetic"] is True


def test_overnight_flag_moves_to_next_date(client: TestClient) -> None:
    body = BODY | {"shift_end": "01:00", "ends_next_day": True}
    data = client.post("/api/v1/shifts/ride-home", json=body).json()
    assert data["shift_end"] == "2027-01-05T07:00:00Z"
    assert data["rides"][data["scenarios"][0]["ride"]]["departure"] == "2027-01-05T07:30:00Z"


def test_example_can_be_analysed(client: TestClient) -> None:
    body = client.get("/api/v1/example").json()
    assert client.post("/api/v1/shifts/ride-home", json=body).status_code == 200


def test_invalid_input_names_field_without_echoing_value(client: TestClient) -> None:
    reply = client.post("/api/v1/shifts/ride-home", json=BODY | {"closing_minutes": -7})
    assert reply.status_code == 422
    assert reply.json()["fields"][0]["field"] == "closing_minutes"
    assert "-7" not in reply.text


def test_unknown_stop(client: TestClient) -> None:
    reply = client.post("/api/v1/shifts/ride-home", json=BODY | {"home_place_id": "nope"})
    assert (reply.status_code, reply.json()["code"]) == (404, "STOP_NOT_FOUND")


def test_missing_schedule_is_503(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    reply = client.get("/api/v1/health")
    assert (reply.status_code, reply.json()["code"]) == (503, "GTFS_FEED_UNAVAILABLE")


def test_schedule_from_an_older_version_is_not_used(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    sqlite3.connect(tmp_path / "schedule.sqlite3").executescript("CREATE TABLE feed (x);")
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    reply = client.get("/api/v1/health")
    assert (reply.status_code, reply.json()["code"]) == (503, "GTFS_FEED_UNAVAILABLE")
    # The operator is told what to run; the reader is not shown commands.
    assert "older version" in caplog.text and "python -m app.ingest cta" in caplog.text
    assert "python" not in reply.json()["message"]


def test_ride_home_with_a_change(client: TestClient) -> None:
    body = BODY | {"home_place_id": HILLTOP, "shift_end": "22:00"}
    # Without permission to change, the original answer stands.
    assert client.post("/api/v1/shifts/ride-home", json=body).json()["status"] == (
        "UNSUPPORTED_ROUTING"
    )
    data = client.post("/api/v1/shifts/ride-home", json=body | {"max_transfers": 2}).json()
    ride = data["rides"][data["scenarios"][0]["ride"]]
    # At the stop 22:15. Train 22:30, bus 22:55, there 23:10, home 23:15 (UTC is +6h).
    assert (ride["departure"], ride["home_at"]) == ("2027-01-05T04:30:00Z", "2027-01-05T05:15:00Z")
    assert [leg["route"]["label"] for leg in ride["legs"]] == ["Demo Line", "30"]
    # The last one leaves at 23:10: 23:10 - 2 - 5 - 22:10 = 53 minutes.
    assert data["max_delay_minutes"] == 53


def test_transfers_do_not_change_a_direct_evening(client: TestClient) -> None:
    direct = client.post("/api/v1/shifts/ride-home", json=BODY).json()
    allowed = client.post("/api/v1/shifts/ride-home", json=BODY | {"max_transfers": 2}).json()
    assert allowed["scenarios"] == direct["scenarios"]


def test_journey_search(client: TestClient) -> None:
    body = {"from_place_id": WORK, "to_place_id": HILLTOP, "date": "2027-01-04", "time": "23:50",
            "arrive_by": True}  # fmt: skip
    (journey,) = client.post("/api/v1/journeys/search", json=body).json()["journeys"]
    assert (journey["departure"], journey["transfers"]) == ("2027-01-05T05:10:00Z", 1)
    reply = client.post("/api/v1/journeys/search", json=body | {"date": "2031-01-01"})
    assert (reply.status_code, reply.json()["code"]) == (400, "OUTSIDE_DATA_COVERAGE")


def test_timetables_are_loaded_before_the_first_question(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    load_timetables()
    with closing(db.open_schedule()) as conn:
        services = {r[0] for r in conn.execute("SELECT DISTINCT service_id FROM trips")}
        assert {(timetable.feed_id(conn), s) for s in services} <= timetable._services.keys()
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    load_timetables()  # no schedule yet is not an error


def test_step_free_ride_home_says_what_it_does_not_know(client: TestClient) -> None:
    usual = client.post("/api/v1/shifts/ride-home", json=BODY).json()
    assert not any("elevator" in n for n in usual["notes"])
    data = client.post("/api/v1/shifts/ride-home", json=BODY | {"step_free": True}).json()
    assert data["rides"] == usual["rides"]  # this line is step-free throughout
    assert any("elevator is out of service" in n for n in data["notes"])
    dock = BODY | {"home_place_id": DOCK, "work_place_id": PARK, "step_free": True}
    notes = client.post("/api/v1/shifts/ride-home", json=dock).json()["notes"]
    assert any("Island Dock: the agency does not say" in n for n in notes)


def test_a_plan_that_is_refused_says_which_part_to_fix(client: TestClient) -> None:
    plan = {"goals": [{"id": "g", "period": "week", "amount": "0"}]}
    reply = client.post("/api/v1/schedule/analyze", json={"plan": plan, "start": "2027-01-04"})
    assert reply.status_code == 422
    assert reply.json()["message"] == (
        "A goal has an answer that cannot be used. Change or delete it under Earnings."
    )
