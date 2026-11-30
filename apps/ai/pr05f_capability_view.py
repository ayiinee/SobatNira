"""Strict display contract for a reviewed, synthetic PR-05F report."""
from json import loads
from pathlib import Path
import re
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

STATUS = Literal["PASS", "FAIL", "BLOCKED", "NOT_RUN", "NOT_IMPLEMENTED"]
Text = Annotated[str, Field(min_length=1, max_length=220, pattern=r"^[^\r\n<>]+$")]
Identifier = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")]
PRIVATE = re.compile(r"://|\bfile:|\b[a-z]:[\\/]|\\\\|\bbearer\s+|[\w.-]+@[\w.-]+\.[a-z]{2,}|"
                     r"\beyJ[\w-]+\.|\+\d[\d(). -]{6,}\d|\b(?:sk-|ghp_|xox[bap]-)[a-z0-9_-]{12,}", re.I)


def summary_only(value: str) -> str:
    if PRIVATE.search(value):
        raise ValueError("CAPABILITY_MATRIX_PRIVATE_REFERENCE")
    return value


class Capability(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: Identifier
    name: Text
    status: STATUS
    provider: Text
    provider_status: STATUS
    execution_id: Identifier | None
    input: Text
    output: Text
    evidence: Annotated[list[Identifier], Field(max_length=6)]
    confidence: Annotated[float, Field(ge=0, le=1)] | None
    validation: Text
    human_review: Text
    error: Identifier | None
    duration_ms: Annotated[float, Field(ge=0, allow_inf_nan=False)] | None

    @field_validator("name", "provider", "input", "output", "validation", "human_review")
    @classmethod
    def summary_only(cls, value: str) -> str:
        return summary_only(value)


class Execution(BaseModel):
    model_config = ConfigDict(extra="forbid")
    agent: Text
    provider: Text
    task_id: Identifier
    execution_id: Identifier
    correlation_id: Identifier | None
    status: STATUS
    lifecycle_status: Literal["QUEUED", "PROCESSING", "COMPLETED", "FAILED", "SUPERSEDED",
                              "PENDING_VALIDATION", "READY", "CANCELLED"]
    started_at: AwareDatetime
    completed_at: AwareDatetime | None
    duration_ms: Annotated[int, Field(ge=0, le=86_400_000)]
    retry_count: Annotated[int, Field(ge=0, le=10)]
    input: Text
    output: Text
    evidence: Annotated[list[Identifier], Field(max_length=6)]
    validation: Text
    human_review: Text
    error: Identifier | None

    @model_validator(mode="after")
    def has_private_safe_trace(self):
        if self.completed_at is not None and self.completed_at < self.started_at:
            raise ValueError("EXECUTION_TIME_ORDER")
        for value in (self.agent, self.provider, self.input, self.output, self.validation, self.human_review,
                      self.execution_id, self.task_id, self.correlation_id, self.error, *self.evidence):
            if value is not None:
                summary_only(value)
        return self


class Matrix(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_version: Literal[1]
    scope: Literal["SYNTHETIC_LOCAL"]
    capabilities: Annotated[list[Capability], Field(min_length=1, max_length=60)]
    executions: Annotated[list[Execution], Field(max_length=80)] = Field(default_factory=list)


def load_matrix(path: Path | None):
    if path is None:
        return None
    with path.open("rb") as handle:
        content = handle.read(128 * 1024 + 1)
    if len(content) > 128 * 1024:
        raise ValueError("CAPABILITY_MATRIX_TOO_LARGE")
    matrix = Matrix.model_validate(loads(content))
    ids = [item.id for item in matrix.capabilities]
    if len(set(ids)) != len(ids):
        raise ValueError("CAPABILITY_MATRIX_DUPLICATE_ID")
    executions = [item.execution_id for item in matrix.executions]
    if len(set(executions)) != len(executions):
        raise ValueError("CAPABILITY_MATRIX_DUPLICATE_EXECUTION")
    return matrix.model_dump(mode="json", exclude_unset=True)
