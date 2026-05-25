from pathlib import Path
from typing import Any

from openpyxl import load_workbook

from fixture_intake_api.services.types import DocumentExtraction, ExtractedCell


def extract_excel(path: Path) -> DocumentExtraction:
    workbook = load_workbook(path, data_only=True, read_only=True)
    rows: list[dict[str, Any]] = []
    row_evidence: list[list[ExtractedCell]] = []
    raw_chunks: list[str] = []

    for sheet in workbook.worksheets:
        sheet_values = list(sheet.iter_rows(values_only=True))
        raw_chunks.append(_sheet_text(sheet.title, sheet_values))
        header_index = _find_header_row(sheet_values)
        if header_index is None:
            continue
        headers = [_normalize_header(value) for value in sheet_values[header_index]]
        for excel_row_number, values in enumerate(
            sheet_values[header_index + 1 :], start=header_index + 2
        ):
            row = {
                headers[index]: value
                for index, value in enumerate(values)
                if index < len(headers) and headers[index] and value not in (None, "")
            }
            if not row:
                continue
            rows.append(row)
            raw_text = " | ".join(f"{key}: {value}" for key, value in row.items())
            row_evidence.append(
                [
                    ExtractedCell(
                        field_name=key,
                        value=str(value),
                        raw_text=raw_text,
                        source_file=path.name,
                        sheet=sheet.title,
                        row=excel_row_number,
                        column=key,
                    )
                    for key, value in row.items()
                ]
            )

    return DocumentExtraction(raw_text="\n\n".join(raw_chunks), rows=rows, row_evidence=row_evidence)


def _find_header_row(rows: list[tuple[Any, ...]]) -> int | None:
    for index, row in enumerate(rows[:30]):
        normalized = {_normalize_header(value) for value in row if value not in (None, "")}
        if normalized & {"tag", "type"} and normalized & {
            "manufacturer",
            "mfr",
            "model",
            "catalog",
            "catalog_number",
        }:
            return index
    return None


def _normalize_header(value: Any) -> str:
    text = str(value or "").strip().lower()
    text = text.replace("#", "number").replace("/", " ")
    return "_".join(text.split())


def _sheet_text(sheet_name: str, rows: list[tuple[Any, ...]]) -> str:
    lines = [f"Sheet: {sheet_name}"]
    for row in rows:
        values = [str(value) for value in row if value not in (None, "")]
        if values:
            lines.append(" | ".join(values))
    return "\n".join(lines)

