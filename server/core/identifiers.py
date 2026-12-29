"""Opaque local IDs and UTC timestamps shared by project history and calculations."""

from datetime import UTC, datetime
from uuid import uuid4


def timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds")


def new_id() -> str:
    return uuid4().hex
