"""Shared validation rules for request bodies and technical field IDs."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

Column = Annotated[str, Field(pattern=r"^c(0|[1-9][0-9]{0,2})$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
