from pathlib import Path

from fastapi import UploadFile
from sqlalchemy.orm import Session

from fixture_intake_api.core.config import get_settings
from fixture_intake_api.db.models import Document, DocumentStatus, Evidence, Fixture, FixtureStatus
from fixture_intake_api.services.confidence import score_fixture
from fixture_intake_api.services.contact_extract import extract_contacts
from fixture_intake_api.services.excel_extractor import extract_excel
from fixture_intake_api.services.file_classifier import classify_file
from fixture_intake_api.services.fixture_candidate_detector import (
    TECHNICAL_FIELDS,
    clean_model_guess,
    detect_fixture_candidates,
    normalize_manufacturer,
    quantity_as_int,
)
from fixture_intake_api.services.ocr import NoopOcrProvider
from fixture_intake_api.services.pdf_extractor import extract_pdf
from fixture_intake_api.services.types import CandidateFixture, DocumentExtraction


class DocumentIntakeAgent:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.settings = get_settings()
        self.ocr = NoopOcrProvider()

    async def save_upload(self, upload: UploadFile) -> Document:
        self.settings.upload_dir.mkdir(parents=True, exist_ok=True)
        document = Document(
            filename=upload.filename or "upload",
            content_type=upload.content_type,
            file_path="",
        )
        self.db.add(document)
        self.db.flush()

        suffix = Path(document.filename).suffix.lower()
        destination = self.settings.upload_dir / f"{document.id}{suffix}"
        content = await upload.read()
        destination.write_bytes(content)
        document.file_path = str(destination)
        self.db.commit()
        self.db.refresh(document)
        return document

    def extract_document(self, document: Document) -> list[Fixture]:
        path = Path(document.file_path)
        extraction = self._extract_file(path)
        if not extraction.raw_text:
            extraction.raw_text = self.ocr.extract_text(path)

        classification = classify_file(document.filename, extraction.raw_text)
        document.raw_text = extraction.raw_text
        document.document_type = classification.document_type
        document.classification_reason = classification.reason

        for existing in list(document.fixtures):
            self.db.delete(existing)
        self.db.flush()

        candidates = detect_fixture_candidates(extraction, document.filename)
        fixtures = [self._persist_candidate(document, candidate) for candidate in candidates]
        document.status = DocumentStatus.extracted
        self.db.commit()
        for fixture in fixtures:
            self.db.refresh(fixture)
        return fixtures

    def _extract_file(self, path: Path) -> DocumentExtraction:
        suffix = path.suffix.lower()
        if suffix == ".pdf":
            return extract_pdf(path)
        if suffix in {".xlsx", ".xlsm", ".xls"}:
            return extract_excel(path)
        raise ValueError(f"Unsupported file type: {suffix}")

    def _persist_candidate(self, document: Document, candidate: CandidateFixture) -> Fixture:
        fields = candidate.fields
        technical_attributes = {
            field: fields.get(field)
            for field in TECHNICAL_FIELDS
            if fields.get(field) not in (None, "")
        }
        contacts = _dedupe_contacts(candidate.contacts + extract_contacts(" ".join(map(str, fields.values()))))
        scored_fields = {
            **fields,
            "quantity": quantity_as_int(fields.get("quantity")),
        }
        confidence, status = score_fixture(scored_fields, candidate.evidence)

        fixture = Fixture(
            document_id=document.id,
            tag=_as_str(fields.get("tag")),
            manufacturer_raw=_as_str(fields.get("manufacturer")),
            manufacturer_normalized=normalize_manufacturer(_as_str(fields.get("manufacturer"))),
            model_number_raw=_as_str(fields.get("model_number")),
            model_number_clean_guess=clean_model_guess(_as_str(fields.get("model_number"))),
            description=_as_str(fields.get("description")),
            fixture_type=_as_str(fields.get("type")),
            quantity=quantity_as_int(fields.get("quantity")),
            technical_attributes=technical_attributes,
            contacts=contacts,
            search_hints=candidate.search_hints,
            confidence=confidence,
            status=status,
        )
        self.db.add(fixture)
        self.db.flush()

        for cell in candidate.evidence:
            self.db.add(
                Evidence(
                    document_id=document.id,
                    fixture_id=fixture.id,
                    field_name=cell.field_name,
                    value=_as_str(cell.value),
                    raw_text=cell.raw_text,
                    source_file=cell.source_file,
                    page=cell.page,
                    sheet=cell.sheet,
                    row=cell.row,
                    column=cell.column,
                    inferred=cell.inferred,
                    extractor=cell.extractor,
                )
            )
        return fixture


def _as_str(value: object) -> str | None:
    if value in (None, ""):
        return None
    return str(value).strip()


def _dedupe_contacts(contacts: list[dict[str, str]]) -> list[dict[str, str]]:
    output: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for contact in contacts:
        key = (contact.get("type", ""), contact.get("value", "").lower())
        if key not in seen and key[1]:
            seen.add(key)
            output.append(contact)
    return output

