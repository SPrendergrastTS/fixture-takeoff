from pathlib import Path
from typing import Any
import re

from fixture_intake_api.services.types import DocumentExtraction, ExtractedCell

SCHEDULE_TABLE_HEADERS = [
    "Type",
    "Description",
    "Manufacturer",
    "Model",
    "Load",
    "Watts Per Foot",
    "Lamp",
    "Driver",
    "Voltage",
    "Mounting",
    "Comments",
    "End Type",
]

FIXTURE_TAG_RE = re.compile(r"^[A-Z]{1,3}\d{1,3}[A-Z]{0,3}$")


def extract_pdf(path: Path) -> DocumentExtraction:
    raw_pages = _extract_page_text(path)
    rows: list[dict[str, Any]] = []
    row_evidence: list[list[ExtractedCell]] = []

    for page_number, table in _extract_pdf_tables(path):
        for row_index, row in enumerate(table, start=1):
            clean_row = {str(k).strip(): v for k, v in row.items() if k}
            if not clean_row:
                continue
            rows.append(clean_row)
            row_text = " | ".join(f"{key}: {value}" for key, value in clean_row.items() if value)
            row_evidence.append(
                [
                    ExtractedCell(
                        field_name=str(key),
                        value=str(value) if value is not None else None,
                        raw_text=row_text,
                        source_file=path.name,
                        page=page_number,
                        row=row_index,
                        column=str(key),
                    )
                    for key, value in clean_row.items()
                    if value not in (None, "")
                ]
            )

    return DocumentExtraction(
        raw_text="\n\n".join(raw_pages),
        rows=rows,
        row_evidence=row_evidence,
    )


def _extract_page_text(path: Path) -> list[str]:
    try:
        import fitz  # PyMuPDF
    except ImportError:
        return []

    pages: list[str] = []
    with fitz.open(path) as doc:
        for page in doc:
            pages.append(page.get_text("text"))
    return pages


def _extract_pdf_tables(path: Path) -> list[tuple[int, list[dict[str, Any]]]]:
    try:
        import pdfplumber
    except ImportError:
        return []

    output: list[tuple[int, list[dict[str, Any]]]] = []
    with pdfplumber.open(path) as pdf:
        for page_number, page in enumerate(pdf.pages, start=1):
            for table in page.extract_tables() or []:
                parsed_rows = _rows_from_pdf_table(table)
                if not parsed_rows:
                    continue
                output.append((page_number, parsed_rows))
    return output


def _rows_from_pdf_table(table: list[list[Any]]) -> list[dict[str, Any]]:
    if not table:
        return []

    if _looks_like_headerless_schedule(table):
        return _rows_with_headers(table, SCHEDULE_TABLE_HEADERS)

    if len(table) < 2:
        return []
    headers = [str(cell).strip() if cell is not None else "" for cell in table[0]]
    if not any(headers):
        return []
    return _rows_with_headers(table[1:], headers)


def _rows_with_headers(rows: list[list[Any]], headers: list[str]) -> list[dict[str, Any]]:
    parsed_rows: list[dict[str, Any]] = []
    for row in rows:
        parsed = {
            headers[index] or f"column_{index + 1}": value
            for index, value in enumerate(row)
            if index < len(headers) and value not in (None, "")
        }
        if parsed:
            parsed_rows.append(parsed)
    return parsed_rows


def _looks_like_headerless_schedule(table: list[list[Any]]) -> bool:
    if len(table) < 3:
        return False
    fixture_like_rows = 0
    for row in table[:8]:
        if len(row) < 4:
            continue
        first = str(row[0] or "").strip().upper()
        manufacturer = str(row[2] or "").strip()
        model = str(row[3] or "").strip()
        if FIXTURE_TAG_RE.match(first) and manufacturer and model:
            fixture_like_rows += 1
    return fixture_like_rows >= 2
