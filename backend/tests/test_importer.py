"""Calendar import: reading events, and deciding who changed what."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
CHICAGO = "America/Chicago"
GYM = {
    "id": "gym", "name": "Recreation", "color": "yellow", "location_id": "g",
    "roles": [{"id": "sup", "name": "Supervisor", "rates": [{"hourly": "20"}]}],
}  # fmt: skip
SHIFT_RULE = {
    "match": "contains", "text": "supervisor", "kind": "shift",
    "employer_id": "gym", "role_id": "sup", "location_id": "g",
}  # fmt: skip
CLASS_RULE = {"match": "is", "text": "algorithms", "kind": "class", "protected": True}


def event(uid: str, title: str, start: str, end: str, *more: str, zone: str = CHICAGO) -> str:
    lines = [f"UID:{uid}", f"SUMMARY:{title}", f"DTSTART;TZID={zone}:{start}",
             f"DTEND;TZID={zone}:{end}", *more]  # fmt: skip
    return "\r\n".join(["BEGIN:VEVENT", *lines, "END:VEVENT"])


def ics(*events: str, name: str = "Work") -> str:
    head = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:test", f"X-WR-CALNAME:{name}"]
    return "\r\n".join([*head, *events, "END:VCALENDAR", ""])


SHIFT = event("s1", "Recreation Supervisor", "20270105T160000", "20270105T200000")
SERIES = event("c1", "Algorithms", "20270104T090000", "20270104T095000",
               "RRULE:FREQ=WEEKLY;COUNT=4")  # fmt: skip


def plan(*rules: dict[str, Any], commitments: Any = (), declined: Any = ()) -> dict[str, Any]:
    return {
        "employers": [GYM],
        "locations": [{"id": "g", "name": "Gym"}],
        "commitments": list(commitments),
        "calendars": [
            {"id": "file:Work", "name": "Work", "rules": list(rules), "declined": list(declined)}
        ],
    }


def preview(text: str | None, with_plan: dict[str, Any], **more: Any) -> dict[str, Any]:
    body = {"plan": with_plan, "first": "2027-01-04", "last": "2027-04-30", "ics": text}
    reply = client.post("/api/v1/calendar/preview", json=body | more)
    assert reply.status_code == 200, reply.text
    return dict(reply.json())


def states(result: dict[str, Any]) -> list[str]:
    return [c["state"] for c in result["changes"]]


def accept(with_plan: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    """What the app does when every offered change is ticked."""
    kept = {c["id"]: c for c in with_plan["commitments"]}
    for change in result["changes"]:
        if change["state"] in ("removed", "missing"):
            del kept[change["existing_id"]]
        elif change["commitment"] and change["state"] in ("new", "changed", "both_changed"):
            kept[change["commitment"]["id"]] = change["commitment"]
    return with_plan | {"commitments": list(kept.values())}


def pay(with_plan: dict[str, Any]) -> str:
    reply = client.post("/api/v1/schedule/analyze", json={"plan": with_plan, "start": "2027-01-04"})
    return str(reply.json()["earnings"]["confirmed"]["gross"])


# ---- reading


def test_nothing_is_guessed_without_a_rule() -> None:
    result = preview(ics(SHIFT, SERIES), plan())
    assert set(states(result)) == {"needs_answer"} and len(states(result)) == 5
    assert all(c["commitment"] is None for c in result["changes"])
    assert result["calendar_id"] == "file:Work"


def test_rules_turn_events_into_paid_shifts_and_unpaid_classes() -> None:
    start = plan(SHIFT_RULE, CLASS_RULE)
    result = preview(ics(SHIFT, SERIES), start)
    assert states(result) == ["new"] * 5
    after = accept(start, result)
    assert pay(after) == "80.00"  # 4 hours at $20; classes are not work
    assert {c["kind"] for c in after["commitments"]} == {"shift", "class"}


def test_series_with_a_skipped_a_moved_and_a_cancelled_week() -> None:
    series = SERIES.replace("COUNT=4", "COUNT=4\r\nEXDATE;TZID=America/Chicago:20270111T090000")
    moved = event("c1", "Algorithms", "20270118T110000", "20270118T115000",
                  "RECURRENCE-ID;TZID=America/Chicago:20270118T090000")  # fmt: skip
    cancelled = event("c1", "Algorithms", "20270125T090000", "20270125T095000",
                      "RECURRENCE-ID;TZID=America/Chicago:20270125T090000",
                      "STATUS:CANCELLED")  # fmt: skip
    result = preview(ics(series, moved, cancelled), plan(CLASS_RULE))
    assert [(c["date"], c["start"]) for c in result["changes"]] == [
        ("2027-01-04", "09:00:00"), ("2027-01-18", "11:00:00"),
    ]  # fmt: skip


def test_other_time_zones_and_clock_changes() -> None:
    # 9:00 in New York is 8:00 in Chicago, on both sides of the change on 14 March.
    weekly = event("n", "Algorithms", "20270308T090000", "20270308T100000",
                   "RRULE:FREQ=WEEKLY;COUNT=2", zone="America/New_York")  # fmt: skip
    utc = "BEGIN:VEVENT\r\nUID:u\r\nSUMMARY:Algorithms\r\nDTSTART:20270106T000000Z\r\n" \
          "DURATION:PT90M\r\nEND:VEVENT"  # fmt: skip
    found = [(c["date"], c["start"], c["end"])
             for c in preview(ics(weekly, utc), plan(CLASS_RULE))["changes"]]  # fmt: skip
    assert found == [
        ("2027-01-05", "18:00:00", "19:30:00"),
        ("2027-03-08", "08:00:00", "09:00:00"),
        ("2027-03-15", "08:00:00", "09:00:00"),
    ]


def test_overnight_shift_keeps_its_start_date() -> None:
    night = event("n", "Supervisor", "20270105T220000", "20270106T030000")
    start = plan(SHIFT_RULE)
    assert pay(accept(start, preview(ics(night), start))) == "100.00"


def test_all_day_and_endless_events_are_shown_but_not_added() -> None:
    holiday = "BEGIN:VEVENT\r\nUID:h\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20270118\r\n" \
              "END:VEVENT"  # fmt: skip
    trip = event("t", "Trip", "20270120T090000", "20270123T090000")
    broken = "BEGIN:VEVENT\r\nUID:b\r\nSUMMARY:Broken\r\nDTSTART:nonsense\r\nEND:VEVENT"
    result = preview(ics(holiday, trip, broken), plan({"match": "all", "kind": "personal"}))
    assert states(result) == ["unsupported", "unsupported"]
    assert result["unreadable"] == 1


@pytest.mark.parametrize(
    "text",
    [
        "hello",
        "",
        "BEGIN:VEVENT\r\nEND:VEVENT\r\n",
        ics(event("x", "x", "20270104T090000", "20270104T091000", "RRULE:FREQ=SECONDLY")),
        ics(event("x", "x", "20270104T090000", "20270104T091000",
                  "RRULE:FREQ=DAILY;BYHOUR=1,2,3,4,5;BYMINUTE=0,10,20,30,40,50")),
    ],
)  # fmt: skip
def test_bad_files_get_a_clear_refusal(text: str) -> None:
    body = {"plan": plan(), "first": "2027-01-04", "last": "2027-04-30", "ics": text}
    reply = client.post("/api/v1/calendar/preview", json=body)
    assert (reply.status_code, reply.json()["code"]) == (422, "INVALID_CALENDAR")


def test_too_many_events() -> None:
    many = [event(str(i), "x", "20270104T090000", "20270104T091000", "RRULE:FREQ=DAILY")
            for i in range(20)]  # fmt: skip
    body = {"plan": plan(), "first": "2027-01-04", "last": "2027-04-30", "ics": ics(*many)}
    assert client.post("/api/v1/calendar/preview", json=body).json()["code"] == "CALENDAR_TOO_LARGE"


# ---- comparing


def imported(*events: str) -> dict[str, Any]:
    start = plan(SHIFT_RULE, CLASS_RULE)
    return accept(start, preview(ics(*events), start))


def edit(with_plan: dict[str, Any], **change: Any) -> dict[str, Any]:
    first, *rest = with_plan["commitments"]
    return with_plan | {"commitments": [first | change, *rest]}


MOVED = SHIFT.replace("T160000", "T170000").replace("T200000", "T210000")


def test_importing_twice_adds_nothing() -> None:
    after = imported(SHIFT, SERIES)
    again = preview(ics(SHIFT, SERIES), after)
    assert set(states(again)) == {"unchanged"}
    assert accept(after, again) == after


def test_calendar_changes_keep_the_users_pay_role_and_notes() -> None:
    mine = edit(imported(SHIFT), hourly_override="25", notes="Bring keys", status="optional")
    (change,) = preview(ics(MOVED), mine)["changes"]
    assert change["state"] == "changed" and change["notes"] == [
        "Was Tue Jan 5, 4:00 PM to 8:00 PM."
    ]
    new = change["commitment"]
    assert (new["start"], new["end"]) == ("17:00:00", "21:00:00")
    assert (new["hourly_override"], new["notes"], new["status"]) == ("25", "Bring keys", "optional")


def test_users_own_time_survives_an_unchanged_calendar() -> None:
    mine = edit(imported(SHIFT), end="21:30:00")
    assert states(preview(ics(SHIFT), mine)) == ["unchanged"]


def test_both_sides_moved_it_so_the_user_chooses_once() -> None:
    mine = edit(imported(SHIFT), end="21:30:00")
    (change,) = preview(ics(MOVED), mine)["changes"]
    assert change["state"] == "both_changed"
    assert change["commitment"]["end"] == "21:00:00" and change["keep"]["end"] == "21:30:00"
    kept = mine | {"commitments": [change["keep"]]}
    assert states(preview(ics(MOVED), kept)) == ["unchanged"]


def test_cancelled_is_offered_for_removal_and_absent_is_only_reported() -> None:
    mine = imported(SHIFT, SERIES)
    cancelled = SHIFT.replace("END:VEVENT", "STATUS:CANCELLED\r\nEND:VEVENT")
    assert states(preview(ics(cancelled, SERIES), mine)).count("removed") == 1
    assert states(preview(ics(SERIES), mine)).count("missing") == 1


def test_connecting_again_finds_the_shifts_that_were_kept() -> None:
    """Disconnecting makes shifts the user's own. They used to be overwritten, notes and all."""
    kept = edit(imported(SHIFT), source=None, notes="Bring keys", hourly_override="25")
    again = kept | {"calendars": []}  # disconnected, so no answers are remembered either

    (same,) = preview(ics(SHIFT), again)["changes"]
    assert same["state"] == "unchanged" and same["existing_id"] == kept["commitments"][0]["id"]
    assert same["commitment"]["source"]["uid"] == "s1"

    (moved,) = preview(ics(MOVED), again)["changes"]
    assert moved["state"] == "both_changed"
    assert moved["notes"] == ["In ShiftRun it is Tue Jan 5, 4:00 PM to 8:00 PM."]
    assert (moved["commitment"]["start"], moved["keep"]["start"]) == ("17:00:00", "16:00:00")
    for choice in (same["commitment"], moved["commitment"], moved["keep"]):
        assert (choice["notes"], choice["hourly_override"]) == ("Bring keys", "25")
    followed = again | {"commitments": [same["commitment"]]}
    assert states(preview(ics(MOVED), followed)) == ["changed"]


def test_shift_typed_in_earlier_is_a_possible_duplicate() -> None:
    typed = {"id": "m", "kind": "shift", "date": "2027-01-05", "start": "16:00", "end": "20:00",
             "employer_id": "gym", "role_id": "sup"}  # fmt: skip
    (change,) = preview(ics(SHIFT), plan(SHIFT_RULE, commitments=[typed]))["changes"]
    assert change["state"] == "duplicate"
    assert change["notes"][-1] == "You already have Recreation at this time."


def test_same_event_twice_in_one_file_under_two_ids() -> None:
    copy = SHIFT.replace("UID:s1", "UID:s2")
    assert states(preview(ics(SHIFT, copy), plan(SHIFT_RULE))) == ["new", "duplicate"]


def test_problems_are_named_before_accepting() -> None:
    poor = plan(SHIFT_RULE | {"location_id": None}, CLASS_RULE)
    poor["employers"] = [GYM | {"roles": [{"id": "sup", "name": "Supervisor", "rates": []}]}]
    clash = event("c9", "Algorithms", "20270105T190000", "20270105T200000")
    shift, lesson = preview(ics(SHIFT, clash), poor)["changes"]
    assert shift["notes"] == ["No place set, so travel is not checked.",
                              "No pay rate for this date.", "Overlaps Algorithms."]  # fmt: skip
    assert "Overlaps Recreation." in lesson["notes"]


def test_declined_events_stay_out_but_can_be_picked_later() -> None:
    (change,) = preview(ics(SHIFT), plan(SHIFT_RULE, declined=["s1|"]))["changes"]
    assert change["state"] == "declined" and change["commitment"]
    (skipped,) = preview(ics(SHIFT), plan(SHIFT_RULE | {"skip": True}))["changes"]
    assert skipped["state"] == "declined" and skipped["commitment"] is None


# ---- Google. The shapes follow the Calendar API reference; no real account was used.


def google(*items: dict[str, Any]) -> dict[str, Any]:
    return {"google": list(items), "google_calendar_id": "me@example.com"}


def at(clock: str, day: str = "2027-01-05") -> dict[str, str]:
    return {"dateTime": f"{day}T{clock}:00-06:00", "timeZone": CHICAGO}


SINGLE = {"id": "g1", "status": "confirmed", "summary": "Gym Supervisor", "start": at("16:00"),
          "end": at("20:00")}  # fmt: skip
REPEAT = {"id": "g2_20270106T150000Z", "recurringEventId": "g2", "summary": "Supervisor",
          "originalStartTime": at("09:00", "2027-01-06"), "start": at("09:00", "2027-01-06"),
          "end": at("10:00", "2027-01-06")}  # fmt: skip


def google_plan() -> dict[str, Any]:
    start = plan(SHIFT_RULE)
    start["calendars"][0]["id"] = "google:me@example.com"
    return start


def test_google_events_import_update_and_disappear() -> None:
    start = google_plan()
    mine = accept(start, preview(None, start, **google(SINGLE, REPEAT)))
    assert pay(mine) == "100.00"
    assert set(states(preview(None, mine, **google(SINGLE, REPEAT)))) == {"unchanged"}
    # A moved repeat keeps its identity through originalStartTime.
    moved = REPEAT | {"start": at("11:00", "2027-01-06"), "end": at("12:00", "2027-01-06")}
    assert states(preview(None, mine, **google(SINGLE, moved))) == ["unchanged", "changed"]
    # Deleted events may arrive with an id only, or not at all.
    gone = {"id": "g1", "status": "cancelled"}
    assert sorted(states(preview(None, mine, **google(gone, REPEAT)))) == ["removed", "unchanged"]
    assert sorted(states(preview(None, mine, **google(REPEAT)))) == ["removed", "unchanged"]


def test_google_cancelled_repeats_time_zones_and_all_day_events() -> None:
    start = google_plan()
    mine = accept(start, preview(None, start, **google(SINGLE, REPEAT)))
    # One date of a series cancelled: Google promises only these three fields.
    names = ("id", "recurringEventId", "originalStartTime")
    cancelled = {k: REPEAT[k] for k in names} | {"status": "cancelled"}
    assert sorted(states(preview(None, mine, **google(SINGLE, cancelled)))) == [
        "removed",
        "unchanged",
    ]
    # The same moment written in another time zone is not a change.
    utc = SINGLE | {
        "start": {"dateTime": "2027-01-05T22:00:00Z"},
        "end": {"dateTime": "2027-01-06T02:00:00Z"},
    }
    assert states(preview(None, mine, **google(utc, REPEAT))) == ["unchanged", "unchanged"]
    # A summer shift keeps its clock time across the clock change.
    summer = {"id": "g3", "summary": "Supervisor", "start": {"dateTime": "2027-04-05T14:00:00Z"},
              "end": {"dateTime": "2027-04-05T18:00:00Z"}}  # fmt: skip
    (change,) = preview(None, start, **google(summer))["changes"]
    assert (change["commitment"]["start"], change["commitment"]["end"]) == ("09:00:00", "13:00:00")
    holiday = {"id": "g4", "summary": "Supervisor", "start": {"date": "2027-01-18"},
               "end": {"date": "2027-01-19"}}  # fmt: skip
    (change,) = preview(None, start, **google(holiday))["changes"]
    assert change["state"] == "unsupported" and change["commitment"] is None


def test_request_must_have_exactly_one_source() -> None:
    body = {"plan": plan(), "first": "2027-01-04", "last": "2027-04-30"}
    assert client.post("/api/v1/calendar/preview", json=body).status_code == 422


# ---- Calendars that are read again and again


def test_a_shift_deleted_and_added_again_under_a_new_id_keeps_what_the_user_set() -> None:
    start = google_plan()
    mine = edit(accept(start, preview(None, start, **google(SINGLE))), hourly_override="25")
    (same,) = preview(None, mine, **google(SINGLE | {"id": "new"}))["changes"]
    assert same["state"] == "unchanged" and same["commitment"]["source"]["uid"] == "new"
    assert same["commitment"]["id"] == mine["commitments"][0]["id"]
    # Moved at the same time, with the old one listed as deleted.
    later = SINGLE | {"id": "new", "start": at("17:00")}
    old = {"id": "g1", "status": "cancelled"}
    (moved,) = preview(None, mine, **google(old, later))["changes"]
    assert moved["state"] == "changed"
    assert moved["commitment"]["start"] == "17:00:00"
    assert moved["commitment"]["hourly_override"] == "25"


def test_two_new_shifts_for_one_gone_are_not_guessed_at() -> None:
    start = google_plan()
    mine = accept(start, preview(None, start, **google(SINGLE)))
    early = SINGLE | {"id": "a", "start": at("08:00"), "end": at("09:00")}
    late = SINGLE | {"id": "b", "start": at("20:00"), "end": at("22:00")}
    result = preview(None, mine, **google(early, late))
    assert sorted(states(result)) == ["new", "new", "removed"]


def test_a_file_that_is_only_part_of_a_calendar_does_not_move_shifts() -> None:
    other = event("s9", "Recreation Supervisor", "20270105T060000", "20270105T080000")
    assert sorted(states(preview(ics(other), imported(SHIFT)))) == ["missing", "new"]


def test_refusing_a_move_is_remembered() -> None:
    mine = imported(SHIFT)
    (change,) = preview(ics(MOVED), mine)["changes"]
    kept = mine | {"commitments": [change["keep"]]}
    assert change["keep"]["start"] == "16:00:00"
    assert states(preview(ics(MOVED), kept)) == ["unchanged"]


# ---- Outlook. The shapes follow the Microsoft Graph reference; no real account was used.


def graph(clock: str, day: str = "2027-01-05") -> dict[str, str]:
    return {"dateTime": f"{day}T{clock}:00.0000000", "timeZone": "UTC"}


MEETING = {"id": "o1", "subject": "Gym Supervisor", "type": "singleInstance", "isAllDay": False,
           "isCancelled": False, "location": {"displayName": "Main  gym"},
           "start": graph("22:00"), "end": graph("02:00", "2027-01-06")}  # fmt: skip
WEEKLY = {"id": "o2-1", "subject": "Supervisor", "type": "occurrence", "seriesMasterId": "o2",
          "originalStart": "2027-01-06T15:00:00Z", "start": graph("15:00", "2027-01-06"),
          "end": graph("16:00", "2027-01-06")}  # fmt: skip


def outlook(*items: dict[str, Any]) -> dict[str, Any]:
    return {"outlook": list(items), "outlook_calendar_id": "AAMk"}


def test_outlook_events_import_update_and_disappear() -> None:
    start = plan(SHIFT_RULE)
    start["calendars"][0]["id"] = "outlook:AAMk"
    result = preview(None, start, **outlook(MEETING, WEEKLY))
    assert result["source"] == "outlook" and states(result) == ["new", "new"]
    mine = accept(start, result)
    assert pay(mine) == "100.00"
    first = result["changes"][0]
    assert (first["start"], first["end"], first["location"]) == ("16:00:00", "20:00:00", "Main gym")
    assert set(states(preview(None, mine, **outlook(MEETING, WEEKLY)))) == {"unchanged"}
    moved = WEEKLY | {"start": graph("17:00", "2027-01-06"), "end": graph("18:00", "2027-01-06")}
    assert states(preview(None, mine, **outlook(MEETING, moved))) == ["unchanged", "changed"]
    cancelled = MEETING | {"isCancelled": True}
    assert states(preview(None, mine, **outlook(cancelled, WEEKLY))) == ["removed", "unchanged"]
    assert states(preview(None, mine, **outlook(WEEKLY))) == ["removed", "unchanged"]


def test_outlook_all_day_and_odd_events() -> None:
    start = plan(SHIFT_RULE)
    start["calendars"][0]["id"] = "outlook:AAMk"
    holiday = MEETING | {"isAllDay": True, "start": graph("00:00", "2027-01-18"),
                         "end": graph("00:00", "2027-01-19")}  # fmt: skip
    odd = MEETING | {"id": "x", "start": {"dateTime": "2027-01-05T10:00:00", "timeZone": "Nowhere"}}
    result = preview(None, start, **outlook(holiday, odd, {"id": "bare"}))
    assert [(c["state"], c["date"]) for c in result["changes"]] == [("unsupported", "2027-01-18")]
    assert result["unreadable"] == 2
