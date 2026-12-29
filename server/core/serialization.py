"""Canonical JSON and change detection for confirmed requests."""

import hashlib
import json


def dump(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, allow_nan=False)


def fingerprint(data):
    return hashlib.sha256(dump(data).encode()).hexdigest()
