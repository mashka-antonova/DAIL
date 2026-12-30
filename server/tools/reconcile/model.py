"""Column references, never labels, enter the reconciliation queries."""

from typing import Literal

from pydantic import Field

from server.core.contracts import Column, Strict
from server.core.errors import Problem

Reason = Literal["missing_key", "invalid_amount", "left_only", "right_only", "amount", "count"]
PAGE = 25


class Source(Strict):
    datasetId: str = Field(pattern=r"^[a-f0-9]{32}$")
    versionId: int = Field(ge=1, le=2**31 - 1)
    keys: list[Column] = Field(min_length=1, max_length=2)
    amount: Column

    def resolve(self, catalog, project):
        data = catalog.dataset(project, self.datasetId, self.versionId)
        fields = [*self.keys, self.amount]
        available = {col["columnId"] for col in data["schema"]}
        if len(set(fields)) != len(fields) or not available.issuperset(fields):
            raise Problem("invalid")
        return catalog.snapshot(data)


class Pair(Strict):
    left: Source
    right: Source

    def resolve(self, catalog, project):
        same = (
            self.left.datasetId == self.right.datasetId
            and self.left.versionId == self.right.versionId
        )
        if len(self.left.keys) != len(self.right.keys) or same:
            raise Problem("invalid")
        return self.left.resolve(catalog, project), self.right.resolve(catalog, project)


class Comparison(Pair):
    reason: Reason | None = None
    offset: int = Field(default=0, ge=0, le=2_000_000)


class Records(Pair):
    # A signed row number locates the group without sending back arbitrary CSV text.
    anchor: int = Field(ge=-1_000_000, le=1_000_000)
    offset: int = Field(default=0, ge=0, le=2_000_000)
