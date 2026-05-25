from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

DocumentTypeLiteral = Literal[
    "fixture_schedule",
    "lighting_schedule",
    "reflected_ceiling_plan",
    "quote",
    "submittal",
    "spec_book",
    "unknown",
]

FixtureStatusLiteral = Literal[
    "ready_for_search",
    "missing_required_data",
    "conflicting_data",
    "low_confidence_extraction",
    "needs_review",
    "approved_for_search",
]


class EvidenceOut(BaseModel):
    id: str | None = None
    fieldName: str
    value: str | None = None
    rawText: str
    sourceFile: str
    page: int | None = None
    sheet: str | None = None
    row: int | None = None
    column: str | None = None
    inferred: bool = False
    extractor: str = "deterministic"

    model_config = ConfigDict(from_attributes=True)


class ConfidenceOut(BaseModel):
    requiredFields: float = 0
    modelConfidence: float = 0
    quantityConfidence: float = 0
    overall: float = 0


class FixtureSeedOut(BaseModel):
    fixtureId: str
    tag: str | None = ""
    manufacturerRaw: str | None = ""
    manufacturerNormalized: str | None = ""
    modelNumberRaw: str | None = ""
    modelNumberCleanGuess: str | None = ""
    description: str | None = ""
    quantity: int | None = None
    technicalAttributes: dict[str, Any] = Field(default_factory=dict)
    contacts: list[dict[str, str]] = Field(default_factory=list)
    sourceEvidence: list[EvidenceOut] = Field(default_factory=list)
    confidence: ConfidenceOut = Field(default_factory=ConfidenceOut)
    status: FixtureStatusLiteral
    searchHints: list[str] = Field(default_factory=list)


class DocumentOut(BaseModel):
    id: str
    filename: str
    contentType: str | None = None
    documentType: DocumentTypeLiteral
    status: str
    classificationReason: str | None = None


class ExtractionResult(BaseModel):
    document: DocumentOut
    fixtures: list[FixtureSeedOut]


class SearchTaskOut(BaseModel):
    id: str
    fixtureId: str
    status: str
    payload: FixtureSeedOut


class CreateSearchTasksRequest(BaseModel):
    fixtureIds: list[str]

