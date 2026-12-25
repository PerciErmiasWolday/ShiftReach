"""Is the loaded schedule still good, and is anything still looking for a newer one?

The refresh job leaves a small note beside the schedule after every look. The web server only reads
it, so the two can run in separate containers.
"""

import json
import os
from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel

from app import db

LOOKS_EVERY = timedelta(days=3)  # the job looks daily and retries hourly, so this is a real problem
WARN_BEFORE_END = timedelta(days=7)


class LastLook(BaseModel):
    """What the refresh job wrote. `failing_since` is empty while all is well."""

    looked_at: datetime
    succeeded_at: datetime | None = None
    failing_since: datetime | None = None
    reason: str = ""


class Concern(BaseModel):
    code: Literal["SCHEDULE_EXPIRED", "SCHEDULE_ENDS_SOON", "REFRESH_STOPPED", "REFRESH_FAILING"]
    message: str


def note_path(folder: Path | None = None) -> Path:
    return (folder or db.DATA_DIR) / "refresh.json"


def read_note(folder: Path | None = None) -> LastLook | None:
    try:
        return LastLook.model_validate_json(note_path(folder).read_text())
    except (OSError, ValueError):
        return None


def write_note(folder: Path, now: datetime, reason: str = "") -> None:
    """Never raises: a full disk must not stop the job that will tidy it up."""
    before = read_note(folder)
    note = LastLook(
        looked_at=now,
        succeeded_at=now if not reason else (before and before.succeeded_at),
        failing_since=None if not reason else (before and before.failing_since) or now,
        reason=reason[:300],
    )
    draft = note_path(folder).with_suffix(".new")
    try:
        draft.write_text(json.dumps(note.model_dump(mode="json")))
        os.replace(draft, note_path(folder))
    except OSError:
        pass


def concerns(feed: Mapping[str, Any], today: date, note: LastLook | None) -> list[Concern]:
    """What an operator should look at, worst first. Demo and hand-imported feeds have no note."""
    found = []
    ends = date.fromisoformat(str(feed["valid_until"]))
    if ends < today:
        found.append(
            Concern(code="SCHEDULE_EXPIRED", message=f"The schedule ended on {ends}. No rides.")
        )
    elif ends - today < WARN_BEFORE_END:
        found.append(Concern(code="SCHEDULE_ENDS_SOON", message=f"The schedule ends on {ends}."))
    if note:
        now = datetime.now(UTC)
        if now - note.looked_at > LOOKS_EVERY:
            found.append(
                Concern(
                    code="REFRESH_STOPPED",
                    message=f"Nothing has looked for a newer one since {note.looked_at:%Y-%m-%d}.",
                )
            )
        elif note.failing_since and now - note.failing_since > LOOKS_EVERY:
            found.append(
                Concern(
                    code="REFRESH_FAILING",
                    message=f"Looking for a new schedule has failed since "
                    f"{note.failing_since:%Y-%m-%d}. The log says why.",
                )
            )
    return found
