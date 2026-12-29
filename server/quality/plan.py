"""Only structured settings reach the engine. A plan always starts with the profile."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from server.core.errors import Problem

Text = Annotated[str, Field(max_length=500)]
Index = Annotated[int, Field(ge=0, lt=200)]
Percent = Annotated[float, Field(ge=0, le=100)]
Number = Annotated[float, Field(allow_inf_nan=False)]
Step = Literal["profile", "exact", "normalized", "key", "conflict", "rules"]
Mode = Literal["exact", "normalized", "key", "conflict"]
DEFAULT_WORDS = [
    "NA",
    "N/A",
    "NULL",
    "None",
    "NaN",
    "н/д",
    "нет данных",
    "неизвестно",
    "Unknown",
    "Undefined",
    "-",
    "–",
    "—",
    "−",
    "?",
]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Policy(Model):
    tokens: list[Text] = Field(default=DEFAULT_WORDS, max_length=500)
    services: list[Text] = Field(default=["-1", "999", "9999"], max_length=500)
    caseSensitive: bool = False
    include: list[Literal["empty", "space", "token", "service"]] = ["empty"]
    region: Literal["auto", "ru", "us", "eu"] = "auto"
    role: Literal["auto", "id", "number", "category", "text", "date"] = "auto"


class Thresholds(Model):
    rare: Percent = 1
    dominant: Percent = 95
    missing: Percent = 30
    iqr: float = Field(1.5, ge=0, le=1e6)
    short: int = Field(1, ge=0, le=104857600)
    long: int = Field(255, ge=0, le=104857600)


class Rule(Model):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,100}$")
    name: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=2000)
    column: Index
    kind: Literal[
        "required", "unique", "min", "max", "range", "allowed", "type", "format", "length"
    ]
    low: Number | None = None
    high: Number | None = None
    exclusive: bool = False
    values: list[Text] = Field(default=[], max_length=1000)
    expected: Text = ""
    severity: Literal["error", "warning", "observation"] = "error"
    missing: Literal["ignore", "fail"] = "ignore"
    enabled: bool = True

    @model_validator(mode="after")
    def check(self):
        if not self.name.strip():
            raise ValueError("name")
        if self.kind in ("min", "range") and self.low is None:
            raise ValueError("min")
        if self.kind in ("max", "range") and self.high is None:
            raise ValueError("max")
        if self.kind == "length":
            bounds = [n for n in (self.low, self.high) if n is not None]
            if not bounds or any(n < 0 or int(n) != n for n in bounds):
                raise ValueError("length")
        if (
            self.kind in ("range", "length")
            and self.low is not None
            and self.high is not None
            and self.low > self.high
        ):
            raise ValueError("range")
        if self.kind == "allowed" and not self.values:
            raise ValueError("list")
        if self.kind == "format" and not self.expected:
            raise ValueError("format")
        if self.kind == "type" and self.expected not in (
            "integer",
            "decimal",
            "boolean",
            "text",
            "date",
            "time",
            "datetime",
            "percent",
            "money",
        ):
            raise ValueError("type")
        return self


class Plan(Model):
    default: Policy = Field(default_factory=Policy, alias="global")
    overrides: dict[str, Policy] = {}
    thresholds: Thresholds = Field(default_factory=Thresholds)
    style: Literal["snake_case", "camelCase", "PascalCase"] = "snake_case"
    normalize: list[Literal["trim", "case", "spaces", "unicode", "invisible", "missing"]] = [
        "unicode",
        "trim",
        "case",
        "spaces",
    ]
    keys: list[Index] = []
    constant: list[Index] = []
    rules: list[Rule] = Field(default=[], max_length=200)
    steps: list[Step] = ["profile", "exact", "rules"]
    question: str = Field("", max_length=2000)

    def validated(self, width):
        for arr in [
            self.steps,
            self.keys,
            self.constant,
            self.normalize,
            [r.id for r in self.rules],
        ]:
            if len(set(arr)) != len(arr):
                raise Problem("invalid")
        if (
            not self.steps
            or self.steps[0] != "profile"
            or self.thresholds.long < self.thresholds.short
            or set(self.keys) & set(self.constant)
            or any(c >= width for c in self.keys + self.constant + [r.column for r in self.rules])
            or set(self.overrides) - set(map(str, range(width)))
        ):
            raise Problem("invalid")
        if ("key" in self.steps or "conflict" in self.steps) and not self.keys:
            raise Problem("audit_key")
        if "conflict" in self.steps and not self.constant:
            raise Problem("audit_constant")
        if "normalized" in self.steps and not self.normalize:
            raise Problem("audit_normalize")
        return self.model_dump(by_alias=True, exclude_none=True)


class Submission(Model):
    settings: Plan
    revision: int | None = None
    sourceRunId: str | None = Field(None, pattern=r"^[a-f0-9]{32}$")


class Verdict(Model):
    status: Literal["review", "confirmed", "accepted", "deferred"]
    comment: str = Field("", max_length=2000)
    reason: str = Field("", max_length=2000)


class Resolution(Model):
    status: Literal["review", "resolved"]
    comment: str = Field("", max_length=2000)
    reason: str = Field("", max_length=2000)


class RowFilter(Model):
    finding: Text | None = None
    column: Index | None = None
    value: str | None = None
    format: Text | None = None
    category: Text | None = None
    bin: int | None = None
    missingCount: int | None = None
    missingAll: list[Index] | None = None
    pattern: list[Index] | None = None
    mode: Mode | None = None
    group: int | None = None
    flag: Text | None = None


class View(Model):
    filter: RowFilter = Field(default_factory=RowFilter)
    offset: int = Field(0, ge=0, le=1_000_000)
    limit: int = Field(50, ge=1, le=50)
    sort: Index | None = None
    desc: bool = False
