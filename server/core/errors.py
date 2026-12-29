"""Stable error codes shared across storage, calculations and the browser."""


class Problem(Exception):
    """Only these codes and numbers cross the API boundary, never cell contents."""

    def __init__(self, code: str, status: int = 422, **details):
        super().__init__(code)
        self.code = code
        self.status = status
        self.details = details
