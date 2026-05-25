from fixture_intake_api.services.fixture_candidate_detector import detect_fixture_candidates
from fixture_intake_api.services.pdf_extractor import _rows_from_pdf_table
from fixture_intake_api.services.types import DocumentExtraction


def test_headerless_lighting_schedule_table_rows_are_mapped() -> None:
    table = [
        [
            "L2A",
            '4"x22\' LINEAR PENDANT',
            "PEERLESS LIGHTING",
            "OPM4 LLP 22FT MSL8",
            "299 VA",
            "14 VA",
            "LED",
            "DIM 0-10V",
            "277 V",
            "PENDANT",
            "MOUNT @ 10'-0\" AFF",
            "L2A",
        ],
        [
            "L2B",
            '4"x16\' LINEAR PENDANT',
            "PEERLESS LIGHTING",
            "OPM4 LLP 16FT MSL8",
            "218 VA",
            "14 VA",
            "LED",
            "DIM 0-10V",
            "277 V",
            "PENDANT",
            "MOUNT @ 10'-0\" AFF",
            "L2B",
        ],
        [
            "L3A",
            '4" SQUARE DOWNLIGHT',
            "GOTHAM LIGHTING",
            "EVO4SQ 40/15 AR LSS MVOLT GZ1",
            "14 VA",
            "",
            "LED",
            "DIM 0-10V",
            "277 V",
            "RECESSED",
            "",
            "L3A",
        ],
    ]

    rows = _rows_from_pdf_table(table)
    candidates = detect_fixture_candidates(DocumentExtraction(raw_text="", rows=rows), "schedule.pdf")

    assert len(candidates) == 3
    assert candidates[0].fields["tag"] == "L2A"
    assert candidates[0].fields["manufacturer"] == "PEERLESS LIGHTING"
    assert candidates[0].fields["model_number"] == "OPM4 LLP 22FT MSL8"
