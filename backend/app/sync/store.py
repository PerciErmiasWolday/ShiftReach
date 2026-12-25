"""What the sync service keeps. Everything that says something about a person is encrypted.

People have no account and no name here: a random secret in a cookie, of which only a hash is kept.
"""

import json
import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from hashlib import sha256
from typing import Any

from cryptography.fernet import InvalidToken, MultiFernet

from app.sync.settings import SyncSettings

TABLES = """
CREATE TABLE IF NOT EXISTS proof (sealed BLOB NOT NULL); -- shows whether the key is the right one
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY,
  secret BLOB NOT NULL UNIQUE,      -- a hash
  seen_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sign_ins ( -- started, not finished
  state BLOB PRIMARY KEY,           -- a hash
  person_secret BLOB NOT NULL,      -- a hash
  provider TEXT NOT NULL,
  connection_id TEXT,               -- when signing in again
  verifier BLOB NOT NULL,           -- encrypted
  expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  person_id INTEGER NOT NULL REFERENCES people ON DELETE CASCADE,
  provider TEXT NOT NULL,
  tokens BLOB,                      -- encrypted; NULL once the provider refuses them
  made_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS calendars (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections ON DELETE CASCADE,
  remote BLOB NOT NULL,             -- encrypted: the provider's id and name for it
  copy BLOB,                        -- encrypted: its events
  checked_at REAL,                  -- the last time it worked
  next_check REAL NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  problem TEXT,
  hook_id TEXT UNIQUE,
  hook BLOB,                        -- encrypted
  hook_secret BLOB,                 -- a hash
  hook_expires REAL
);
CREATE INDEX IF NOT EXISTS due ON calendars (next_check);
CREATE INDEX IF NOT EXISTS of_person ON connections (person_id);
CREATE INDEX IF NOT EXISTS of_connection ON calendars (connection_id);
"""
# Every encrypted column.
SEALED = {
    "proof": ["sealed"],
    "sign_ins": ["verifier"],
    "connections": ["tokens"],
    "calendars": ["remote", "copy", "hook"],
}


def digest(secret: str) -> bytes:
    """Enough for long random secrets. It would not be for passwords, and there are none."""
    return sha256(secret.encode()).digest()


class Store:
    def __init__(self, settings: SyncSettings) -> None:
        self.vault: MultiFernet = settings.vault
        self.path = settings.folder / "sync.sqlite3"
        settings.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        # Create it closed to others, instead of closing it afterwards.
        os.close(os.open(self.path, os.O_CREAT | os.O_RDWR, 0o600))
        with self.open() as db:
            db.executescript(TABLES)
            proof = db.execute("SELECT sealed FROM proof").fetchone()
            if proof is None:
                db.execute("INSERT INTO proof VALUES (?)", (self.seal("ShiftRun"),))
            else:
                try:
                    self.unseal(proof["sealed"])
                except InvalidToken:
                    raise SystemExit(
                        "SHIFTREACH_SYNC_KEY is not the key the stored calendars were saved with. "
                        "Put the old key after the new one, with a comma between them. "
                        "See docs/calendar-sync.md."
                    ) from None
            self._use_newest_key(db)

    def _use_newest_key(self, db: sqlite3.Connection) -> None:
        """Save everything again with the first key, so that an old one can be taken away after
        one start with both."""
        for table, columns in SEALED.items():
            for column in columns:
                rows = db.execute(
                    f"SELECT rowid AS row, {column} AS sealed FROM {table}"
                    f" WHERE {column} IS NOT NULL"
                ).fetchall()
                for row in rows:
                    db.execute(
                        f"UPDATE {table} SET {column} = ? WHERE rowid = ?",
                        (self.vault.rotate(row["sealed"]), row["row"]),
                    )

    @contextmanager
    def open(self) -> Iterator[sqlite3.Connection]:
        """One transaction. Never hold it while talking to a provider."""
        db = sqlite3.connect(self.path, timeout=10)
        try:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys = ON")
            db.execute("PRAGMA secure_delete = ON")  # overwrite what is deleted
            with db:
                yield db
        finally:
            db.close()

    def seal(self, value: Any) -> bytes:
        return self.vault.encrypt(json.dumps(value, separators=(",", ":")).encode())

    def unseal(self, sealed: bytes) -> Any:
        return json.loads(self.vault.decrypt(sealed))
