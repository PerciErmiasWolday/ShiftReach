import os
import sqlite3
from collections.abc import Iterator
from pathlib import Path

import pytest

# Property tests ask thousands of questions a minute. The limits have tests of their own.
os.environ["SHIFTREACH_REQUESTS_PER_MINUTE"] = "1000000"

from app.db import open_schedule
from app.ingest import import_feed
from app.synthetic import write_feed


@pytest.fixture(scope="session")
def synthetic_db(tmp_path_factory: pytest.TempPathFactory) -> Path:
    folder = tmp_path_factory.mktemp("feed")
    write_feed(folder / "feed.zip")
    import_feed(folder / "feed.zip", "test", synthetic=True, target=folder / "schedule.sqlite3")
    return folder / "schedule.sqlite3"


@pytest.fixture
def conn(synthetic_db: Path) -> Iterator[sqlite3.Connection]:
    connection = open_schedule(synthetic_db)
    yield connection
    connection.close()
