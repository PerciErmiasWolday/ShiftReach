"""What the person running the server has to provide. Half a setup stops the server."""

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, MultiFernet

from app.db import DATA_DIR
from app.limits import setting

HOW = "See docs/calendar-sync.md."


@dataclass(frozen=True)
class Client:
    id: str
    secret: str


@dataclass(frozen=True)
class SyncSettings:
    vault: MultiFernet
    public_url: str  # where people open ShiftRun, without a slash at the end
    folder: Path
    clients: dict[str, Client]  # by provider
    most_people: int = 200

    @property
    def is_https(self) -> bool:
        return self.public_url.startswith("https://")


def _text(name: str) -> str:
    return os.environ.get(name, "").strip()


def from_environment() -> SyncSettings | None:
    keys = [k.strip() for k in _text("SHIFTREACH_SYNC_KEY").split(",") if k.strip()]
    if not keys:
        return None
    try:
        vault = MultiFernet([Fernet(k) for k in keys])
    except ValueError:
        # `from None`: the key itself must not end up in a log.
        raise SystemExit(f"SHIFTREACH_SYNC_KEY is not a usable key. {HOW}") from None

    url = _text("SHIFTREACH_PUBLIC_URL").rstrip("/")
    parts = urlsplit(url)
    local = parts.scheme == "http" and parts.hostname == "localhost"
    if not (parts.scheme == "https" or local) or not parts.hostname or parts.path or parts.query:
        raise SystemExit(
            "SHIFTREACH_PUBLIC_URL must be the https address people open, such as "
            f"https://shiftrun.example (or http://localhost:8080 for a test). {HOW}"
        )

    clients = {}
    for provider in ("google", "microsoft"):
        name = f"SHIFTREACH_{provider.upper()}_CLIENT"
        client = Client(_text(f"{name}_ID"), _text(f"{name}_SECRET"))
        if bool(client.id) != bool(client.secret):
            raise SystemExit(f"{name}_ID and {name}_SECRET must be set together. {HOW}")
        if client.id:
            clients[provider] = client
    if not clients:
        raise SystemExit(f"SHIFTREACH_SYNC_KEY is set, but no Google or Microsoft client. {HOW}")
    return SyncSettings(
        vault, url, Path(_text("SHIFTREACH_SYNC_DIR") or DATA_DIR / "sync"), clients,
        setting("SHIFTREACH_SYNC_MOST_PEOPLE", 200),
    )  # fmt: skip
