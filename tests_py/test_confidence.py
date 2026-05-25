from fixture_intake_api.db.models import FixtureStatus
from fixture_intake_api.services.confidence import score_fixture
from fixture_intake_api.services.types import ExtractedCell


def cell(field: str, value: str) -> ExtractedCell:
    return ExtractedCell(
        field_name=field,
        value=value,
        raw_text=f"{field}: {value}",
        source_file="schedule.xlsx",
    )


def test_ready_when_required_fields_have_evidence() -> None:
    confidence, status = score_fixture(
        {"tag": "A1", "manufacturer": "Lithonia", "model_number": "ABC-123", "quantity": 4},
        [
            cell("tag", "A1"),
            cell("manufacturer", "Lithonia"),
            cell("model_number", "ABC-123"),
            cell("quantity", "4"),
        ],
    )

    assert status == FixtureStatus.ready_for_search
    assert confidence["requiredFields"] == 1
    assert confidence["modelConfidence"] > confidence["quantityConfidence"]


def test_missing_required_data_status() -> None:
    confidence, status = score_fixture(
        {"tag": "A1", "manufacturer": "", "model_number": "ABC-123"},
        [cell("tag", "A1"), cell("model_number", "ABC-123")],
    )

    assert status == FixtureStatus.missing_required_data
    assert confidence["requiredFields"] < 1


def test_conflicting_required_evidence_status() -> None:
    _, status = score_fixture(
        {"tag": "A1", "manufacturer": "Lithonia", "model_number": "ABC-123"},
        [
            cell("tag", "A1"),
            cell("manufacturer", "Lithonia"),
            cell("manufacturer", "Acuity"),
            cell("model_number", "ABC-123"),
        ],
    )

    assert status == FixtureStatus.conflicting_data

