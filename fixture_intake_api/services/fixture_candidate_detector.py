import re
from typing import Any

from fixture_intake_api.services.contact_extract import extract_contacts
from fixture_intake_api.services.types import CandidateFixture, DocumentExtraction, ExtractedCell

FIELD_ALIASES = {
    "tag": {"tag", "type", "fixture_type", "fixture", "mark", "symbol", "ref"},
    "manufacturer": {"manufacturer", "mfr", "make", "brand"},
    "model_number": {
        "model",
        "model_number",
        "catalog",
        "catalog_number",
        "cat",
        "catalog_no",
        "catalog_number.",
        "part_number",
        "product_range_code_no",
    },
    "description": {"description", "desc", "fixture_description", "lamp_description"},
    "quantity": {"quantity", "qty", "count"},
    "voltage": {"voltage", "volt", "volts"},
    "wattage": {"wattage", "watts", "w"},
    "lumens": {"lumens", "lumen", "lm"},
    "cct": {"cct", "color_temperature", "kelvin", "k"},
    "cri": {"cri"},
    "finish": {"finish", "color"},
    "mounting": {"mounting", "mount", "installation"},
    "size": {"size", "dimensions", "length"},
    "location": {"location", "room", "area", "space"},
    "remarks": {"remarks", "notes", "comment", "comments"},
}

TECHNICAL_FIELDS = {
    "voltage",
    "wattage",
    "lumens",
    "cct",
    "cri",
    "finish",
    "mounting",
    "size",
    "location",
    "remarks",
}

TAG_LINE_RE = re.compile(
    r"\b(?P<tag>[A-Z]{1,4}[-\dA-Z]*)\b.+?\b(?P<mfr>[A-Z][A-Za-z0-9 &.\-]{2,})\b.+?\b(?P<model>[A-Z0-9][A-Z0-9\-./ ]{3,})",
    re.MULTILINE,
)

TAG_WITH_DIGIT_RE = re.compile(r"^[A-Z]{1,6}[-\s]?\d{1,3}[A-Z]{0,4}$", re.IGNORECASE)
LETTER_TAG_RE = re.compile(r"^[A-Z]{1,3}$", re.IGNORECASE)

GENERIC_IDENTITY_VALUES = {
    "all",
    "and",
    "as equal",
    "ceiling",
    "codes",
    "comparable",
    "considered",
    "contractor",
    "driver",
    "elevations",
    "for",
    "install",
    "installed",
    "manufacturer",
    "national",
    "plans",
    "product or manufacturer",
    "provided",
    "required",
    "sample",
    "source",
    "source is named",
    "systems",
    "team",
    "to compliance with requirements",
    "will be",
}


def detect_fixture_candidates(extraction: DocumentExtraction, source_file: str) -> list[CandidateFixture]:
    candidates = _from_rows(extraction)
    if candidates:
        return candidates
    # Raw PDF text loses table boundaries and routinely turns specification prose or product
    # descriptions into fake rows. For intake seeds, no candidate is better than bad candidates.
    return []


def _from_rows(extraction: DocumentExtraction) -> list[CandidateFixture]:
    candidates: list[CandidateFixture] = []
    for index, row in enumerate(extraction.rows):
        mapped: dict[str, Any] = {}
        evidence = extraction.row_evidence[index] if index < len(extraction.row_evidence) else []
        normalized_evidence: list[ExtractedCell] = []
        for key, value in row.items():
            field_name = canonical_field_name(key)
            if not field_name:
                continue
            mapped[field_name] = clean_field_value(field_name, value)
            for cell in evidence:
                if cell.column == key or cell.field_name == key:
                    cell.field_name = field_name
                    cell.value = str(mapped[field_name]) if mapped[field_name] is not None else None
                    normalized_evidence.append(cell)
        _derive_fields_from_composite_cells(row, evidence, mapped, normalized_evidence)
        if _is_plausible_fixture_candidate(mapped):
            row_text = " ".join(str(value) for value in row.values() if value not in (None, ""))
            candidates.append(
                CandidateFixture(
                    fields=mapped,
                    evidence=normalized_evidence,
                    contacts=extract_contacts(row_text),
                    search_hints=_search_hints(mapped),
                )
            )
    return candidates


def _from_text(text: str, source_file: str) -> list[CandidateFixture]:
    candidates: list[CandidateFixture] = []
    for match in TAG_LINE_RE.finditer(text or ""):
        raw_text = match.group(0)
        fields = {
            "tag": match.group("tag"),
            "manufacturer": match.group("mfr").strip(),
            "model_number": match.group("model").strip(),
        }
        if not _is_plausible_text_fixture_candidate(fields):
            continue
        candidates.append(
            CandidateFixture(
                fields=fields,
                evidence=[
                    ExtractedCell(
                        field_name=field,
                        value=value,
                        raw_text=raw_text,
                        source_file=source_file,
                    )
                    for field, value in fields.items()
                ],
                contacts=extract_contacts(raw_text),
                search_hints=_search_hints(fields),
            )
        )
    return candidates


def _is_plausible_fixture_candidate(fields: dict[str, Any]) -> bool:
    tag = clean_value(fields.get("tag"))
    manufacturer = clean_value(fields.get("manufacturer"))
    model = clean_value(fields.get("model_number"))

    has_manufacturer = is_plausible_manufacturer(manufacturer)
    has_model = is_plausible_model_number(model)

    if is_plausible_tag(tag):
        return has_manufacturer or has_model or _technical_field_count(fields) > 0

    # Some fixture schedules use letter-only type marks (A, B, C). Keep those only when
    # the row also has a product identity; otherwise prose tables become fake fixtures.
    if is_letter_only_tag(tag):
        return has_manufacturer and has_model

    return False


def _is_plausible_text_fixture_candidate(fields: dict[str, Any]) -> bool:
    return (
        is_plausible_tag(fields.get("tag"))
        and is_plausible_manufacturer(fields.get("manufacturer"))
        and is_plausible_model_number(fields.get("model_number"))
    )


def is_plausible_tag(value: Any) -> bool:
    text = str(value or "").strip().upper().replace(" ", "")
    return bool(text and len(text) <= 12 and TAG_WITH_DIGIT_RE.match(text))


def is_letter_only_tag(value: Any) -> bool:
    text = str(value or "").strip().upper()
    return bool(text and LETTER_TAG_RE.match(text))


def is_plausible_manufacturer(value: Any) -> bool:
    text = _normalized_identity_value(value)
    if not text or text in GENERIC_IDENTITY_VALUES:
        return False
    if len(text) < 3 or len(text) > 80:
        return False
    if len(text.split()) > 6:
        return False
    return any(char.isalpha() for char in text)


def is_plausible_model_number(value: Any) -> bool:
    text = _normalized_identity_value(value)
    if not text or text in GENERIC_IDENTITY_VALUES:
        return False
    compact = re.sub(r"[\s./-]+", "", text)
    if len(compact) < 3 or len(compact) > 48:
        return False
    return any(char.isdigit() for char in compact) or any(mark in str(value) for mark in "-./")


def _technical_field_count(fields: dict[str, Any]) -> int:
    return sum(1 for field in TECHNICAL_FIELDS if clean_value(fields.get(field)) not in (None, ""))


def _normalized_identity_value(value: Any) -> str:
    return " ".join(str(value or "").strip().lower().split())


def canonical_field_name(header: str) -> str | None:
    normalized = str(header or "").strip().lower().replace("#", "number")
    normalized = "_".join(
        normalized.replace("/", " ")
        .replace(".", "")
        .replace("&", " ")
        .replace("(", " ")
        .replace(")", " ")
        .split()
    )
    for field_name, aliases in FIELD_ALIASES.items():
        if normalized in aliases:
            return field_name
    if "catalog" in normalized or "model" in normalized:
        return "model_number"
    if "code" in normalized and "product" in normalized:
        return "model_number"
    if "manufacturer" in normalized:
        return "manufacturer"
    if normalized.startswith("qty"):
        return "quantity"
    return None


def clean_field_value(field_name: str, value: Any) -> Any:
    raw_text = str(value or "")
    cleaned = clean_value(value)
    if not isinstance(cleaned, str):
        return cleaned
    if field_name == "manufacturer":
        return extract_labeled_value(raw_text, "Company") or cleaned
    if field_name == "model_number":
        return extract_labeled_value(raw_text, "Luminaire code") or extract_labeled_value(
            raw_text, "Code"
        ) or cleaned
    return cleaned


def clean_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, str):
        cleaned = " ".join(value.split())
        return cleaned or None
    return value


def extract_labeled_value(text: str, label: str) -> str | None:
    pattern = re.compile(
        rf"{re.escape(label)}\s*:\s*(?P<value>.+?)(?=\n[A-Za-z][A-Za-z /&().-]{{1,35}}\s*:|\n\*|\n-|$)",
        re.IGNORECASE | re.DOTALL,
    )
    match = pattern.search(text)
    if not match:
        return None
    value = " ".join(match.group("value").split())
    return value or None


def _derive_fields_from_composite_cells(
    row: dict[str, Any],
    evidence: list[ExtractedCell],
    mapped: dict[str, Any],
    normalized_evidence: list[ExtractedCell],
) -> None:
    for key, value in row.items():
        text = str(value or "")
        if not text.strip():
            continue
        normalized_key = str(key or "").strip().lower()
        source_cell = _source_cell_for_column(evidence, key)
        if "lamp" in normalized_key:
            _set_parsed_field(
                "lumens",
                _regex_value(text, r"luminaire lumens output\s*:\s*([^\n]+)"),
                mapped,
                normalized_evidence,
                source_cell,
            )
            _set_parsed_field(
                "wattage",
                _regex_value(text, r"power consumptions?\s*:\s*([^\n]+)"),
                mapped,
                normalized_evidence,
                source_cell,
            )
            _set_parsed_field(
                "cct",
                _regex_value(text, r"colour temperature\s*:\s*([^\n]+)"),
                mapped,
                normalized_evidence,
                source_cell,
            )
            _set_parsed_field(
                "cri",
                _regex_value(text, r"colour rendering\s*\(cri\)\s*([^\n]+)"),
                mapped,
                normalized_evidence,
                source_cell,
            )
        if "general" in normalized_key:
            _set_parsed_field(
                "finish",
                _regex_value(text, r"finish\s*:\s*([^\n]+)"),
                mapped,
                normalized_evidence,
                source_cell,
            )
        if "description" in normalized_key:
            _set_parsed_field(
                "location",
                _regex_value(text, r"location\s*:\s*([^\n]+)"),
                mapped,
                normalized_evidence,
                source_cell,
            )


def _source_cell_for_column(evidence: list[ExtractedCell], column: str) -> ExtractedCell | None:
    for cell in evidence:
        if cell.column == column or cell.field_name == column:
            return cell
    return None


def _set_parsed_field(
    field_name: str,
    value: str | None,
    mapped: dict[str, Any],
    normalized_evidence: list[ExtractedCell],
    source_cell: ExtractedCell | None,
) -> None:
    if not value or mapped.get(field_name):
        return
    mapped[field_name] = value
    if not source_cell:
        return
    normalized_evidence.append(
        ExtractedCell(
            field_name=field_name,
            value=value,
            raw_text=source_cell.raw_text,
            source_file=source_cell.source_file,
            page=source_cell.page,
            sheet=source_cell.sheet,
            row=source_cell.row,
            column=source_cell.column,
            inferred=False,
            extractor=source_cell.extractor,
        )
    )


def _regex_value(text: str, pattern: str) -> str | None:
    match = re.search(pattern, text, re.IGNORECASE)
    if not match:
        return None
    value = " ".join(match.group(1).split())
    return value or None


def normalize_manufacturer(value: str | None) -> str | None:
    if not value:
        return None
    return " ".join(str(value).replace(",", " ").split()).title()


def clean_model_guess(value: str | None) -> str | None:
    if not value:
        return None
    return re.sub(r"\s+", "", str(value).strip().upper())


def quantity_as_int(value: Any) -> int | None:
    if value in (None, ""):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    match = re.search(r"\d+", str(value))
    return int(match.group(0)) if match else None


def _search_hints(fields: dict[str, Any]) -> list[str]:
    hints: list[str] = []
    manufacturer = fields.get("manufacturer")
    model = fields.get("model_number")
    if manufacturer:
        hints.append(str(manufacturer))
    if manufacturer and model:
        hints.append(f"{manufacturer} {model}")
    elif model:
        hints.append(str(model))
    return hints
