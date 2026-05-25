from collections import defaultdict
from typing import Any

from fixture_intake_api.db.models import FixtureStatus
from fixture_intake_api.services.types import ExtractedCell

REQUIRED_FIELDS = ("tag", "manufacturer", "model_number")


def score_fixture(fields: dict[str, Any], evidence: list[ExtractedCell]) -> tuple[dict[str, float], FixtureStatus]:
    present_required = [field for field in REQUIRED_FIELDS if _has_value(fields.get(field))]
    required_score = len(present_required) / len(REQUIRED_FIELDS)
    field_evidence = {cell.field_name for cell in evidence if _has_value(cell.value)}

    model_confidence = 0.0
    if _has_value(fields.get("model_number")):
        model_confidence = 0.72
        if "model_number" in field_evidence:
            model_confidence += 0.18
        if _has_value(fields.get("manufacturer")) and "manufacturer" in field_evidence:
            model_confidence += 0.05
    model_confidence = min(model_confidence, 1.0)

    quantity_confidence = 0.0
    if _has_value(fields.get("quantity")):
        quantity_confidence = 0.7 + (0.2 if "quantity" in field_evidence else 0)
    quantity_confidence = min(quantity_confidence, 1.0)

    conflict = has_conflicting_evidence(evidence)
    overall = round(
        (required_score * 0.45)
        + (model_confidence * 0.35)
        + ((quantity_confidence if quantity_confidence else 0.5) * 0.1)
        + ((len(field_evidence) / 8) * 0.1),
        3,
    )

    confidence = {
        "requiredFields": round(required_score, 3),
        "modelConfidence": round(model_confidence, 3),
        "quantityConfidence": round(quantity_confidence, 3),
        "overall": min(overall, 1.0),
    }

    if conflict:
        return confidence, FixtureStatus.conflicting_data
    if required_score < 1:
        return confidence, FixtureStatus.missing_required_data
    if model_confidence < 0.6 or confidence["overall"] < 0.65:
        return confidence, FixtureStatus.low_confidence_extraction
    return confidence, FixtureStatus.ready_for_search


def has_conflicting_evidence(evidence: list[ExtractedCell]) -> bool:
    values_by_field: dict[str, set[str]] = defaultdict(set)
    for cell in evidence:
        if cell.field_name not in REQUIRED_FIELDS or not _has_value(cell.value):
            continue
        values_by_field[cell.field_name].add(str(cell.value).strip().lower())
    return any(len(values) > 1 for values in values_by_field.values())


def _has_value(value: Any) -> bool:
    return value is not None and str(value).strip() != ""

