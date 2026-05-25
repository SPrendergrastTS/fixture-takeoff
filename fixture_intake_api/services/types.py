from dataclasses import dataclass, field
from typing import Any


@dataclass
class ExtractedCell:
    field_name: str
    value: str | None
    raw_text: str
    source_file: str
    page: int | None = None
    sheet: str | None = None
    row: int | None = None
    column: str | None = None
    inferred: bool = False
    extractor: str = "deterministic"


@dataclass
class CandidateFixture:
    fields: dict[str, Any] = field(default_factory=dict)
    evidence: list[ExtractedCell] = field(default_factory=list)
    contacts: list[dict[str, str]] = field(default_factory=list)
    search_hints: list[str] = field(default_factory=list)


@dataclass
class DocumentExtraction:
    raw_text: str
    rows: list[dict[str, Any]] = field(default_factory=list)
    row_evidence: list[list[ExtractedCell]] = field(default_factory=list)

