from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import app
from app.synthetic import HOME, WORK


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
