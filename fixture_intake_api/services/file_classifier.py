from dataclasses import dataclass
from pathlib import Path

from fixture_intake_api.db.models import DocumentType


@dataclass(frozen=True)
class Classification:
    document_type: DocumentType
    reason: str


KEYWORDS: list[tuple[DocumentType, tuple[str, ...]]] = [
    (DocumentType.reflected_ceiling_plan, ("reflected ceiling plan", "rcp", "ceiling plan")),
    (DocumentType.fixture_schedule, ("fixture schedule", "luminaire schedule")),
    (DocumentType.lighting_schedule, ("lighting schedule", "lighting fixture schedule")),
    (DocumentType.quote, ("quotation", "quote", "proposal", "unit price", "extended price")),
    (DocumentType.submittal, ("submittal", "shop drawing", "product data")),
    (DocumentType.spec_book, ("specification section", "division 26", "section 265", "part 1", "part 2")),
]


def classify_file(filename: str, raw_text: str) -> Classification:
    suffix = Path(filename).suffix.lower()
    text = (raw_text or "").lower()
    if suffix in {".xlsx", ".xlsm", ".xls", ".csv"} and any(
        word in text for word in ("tag", "manufacturer", "catalog", "model", "fixture")
    ):
        return Classification(DocumentType.fixture_schedule, "Spreadsheet contains fixture schedule columns.")

    for doc_type, keywords in KEYWORDS:
        matched = [keyword for keyword in keywords if keyword in text]
        if matched:
            return Classification(doc_type, f"Matched keywords: {', '.join(matched[:3])}.")

    if any(word in text for word in ("manufacturer", "catalog", "fixture", "luminaire")):
        return Classification(DocumentType.fixture_schedule, "Contains fixture/manufacturer/catalog terms.")

    return Classification(DocumentType.unknown, "No reliable document type keywords found.")

