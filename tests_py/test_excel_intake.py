from pathlib import Path

from openpyxl import Workbook

from fixture_intake_api.services.excel_extractor import extract_excel
from fixture_intake_api.services.fixture_candidate_detector import detect_fixture_candidates
from fixture_intake_api.services.types import DocumentExtraction, ExtractedCell


def test_extracts_fixture_candidates_from_excel(tmp_path: Path) -> None:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Lighting Schedule"
    sheet.append(["Tag", "Manufacturer", "Catalog Number", "Qty", "Voltage", "Notes"])
    sheet.append(["A1", "Lithonia", "CPANL-2X4-40LM", 12, "120V", "Lobby"])
    path = tmp_path / "schedule.xlsx"
    workbook.save(path)

    extraction = extract_excel(path)
    candidates = detect_fixture_candidates(extraction, path.name)

    assert len(candidates) == 1
    assert candidates[0].fields["tag"] == "A1"
    assert candidates[0].fields["manufacturer"] == "Lithonia"
    assert candidates[0].fields["model_number"] == "CPANL-2X4-40LM"
    assert candidates[0].fields["quantity"] == 12
    assert any(item.field_name == "model_number" for item in candidates[0].evidence)


def test_detects_bpr_card_style_pdf_table_row() -> None:
    raw_row = {
        "Ref.": "L4b",
        "Description": "Spike wide beam mini spotlight\nLocation: Colonnade front planter\nControl: DALI",
        "Manufacturer": "Company:\nLight Projects\nContact:\nDarren Pitman\nemail:\ndp@lightprojects.co.uk",
        "Product\nrange &\nCode No.": "Range:\nLEDSTAR Mini spotlight\nLuminaire code:\n4531 0 00 1 0 - 927\n70\n*Finish TBC",
        "Lamp(s)": "Luminaire lumens output:\n275lm\nPower consumptions: 3W\nColour temperature: 2700K\nColour rendering (CRI) 90+",
    }
    raw_text = " | ".join(f"{key}: {value}" for key, value in raw_row.items())
    extraction = DocumentExtraction(
        raw_text=raw_text,
        rows=[raw_row],
        row_evidence=[
            [
                ExtractedCell(
                    field_name=key,
                    value=value,
                    raw_text=raw_text,
                    source_file="bpr-schedule.pdf",
                    page=2,
                    row=1,
                    column=key,
                )
                for key, value in raw_row.items()
            ]
        ],
    )

    candidates = detect_fixture_candidates(extraction, "bpr-schedule.pdf")

    assert len(candidates) == 1
    assert candidates[0].fields["tag"] == "L4b"
    assert candidates[0].fields["manufacturer"] == "Light Projects"
    assert candidates[0].fields["model_number"] == "4531 0 00 1 0 - 927 70"
    assert candidates[0].fields["lumens"] == "275lm"
    assert candidates[0].fields["wattage"] == "3W"
    assert candidates[0].fields["cct"] == "2700K"
    assert candidates[0].fields["cri"] == "90+"


def test_rejects_specification_prose_as_fixture_rows() -> None:
    rows = [
        {
            "Type": "SOLE",
            "Manufacturer": "PRODUCT OR MANUFACTURER",
            "Model": "SOURCE",
            "Qty": "-",
        },
        {
            "Type": "SINGLE",
            "Manufacturer": "PRODUCT OR MANUFACTURER",
            "Model": "SOURCE IS NAMED",
            "Qty": "-",
        },
        {
            "Type": "SUBJECT",
            "Manufacturer": "TO COMPLIANCE WITH REQUIREMENTS",
            "Model": "COMPARABLE",
            "Qty": "-",
        },
    ]
    extraction = DocumentExtraction(raw_text="", rows=rows, row_evidence=[[] for _ in rows])

    candidates = detect_fixture_candidates(extraction, "specification.pdf")

    assert candidates == []


def test_rejects_specification_prose_from_raw_text_fallback() -> None:
    extraction = DocumentExtraction(
        raw_text="\n".join(
            [
                "LIGHTING FIXTURES IN SPECIFIED CEILING CONDITION.",
                "MOUNTING DETAILS WITH ARCHITECTURAL PLANS.",
                "REQUEST FROM THE DESIGN TEAM.",
            ]
        )
    )

    candidates = detect_fixture_candidates(extraction, "specification.pdf")

    assert candidates == []


def test_keeps_letter_only_tag_when_product_identity_is_present() -> None:
    row = {
        "Type": "A",
        "Manufacturer": "Lithonia",
        "Model": "CPANL-2X4-40LM",
        "Qty": 4,
    }
    extraction = DocumentExtraction(raw_text="", rows=[row], row_evidence=[[]])

    candidates = detect_fixture_candidates(extraction, "schedule.xlsx")

    assert len(candidates) == 1
    assert candidates[0].fields["tag"] == "A"
    assert candidates[0].fields["manufacturer"] == "Lithonia"
