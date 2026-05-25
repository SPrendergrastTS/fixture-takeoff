from fixture_intake_api.db.models import Document, Evidence, Fixture, SearchTask
from fixture_intake_api.schemas import (
    ConfidenceOut,
    DocumentOut,
    EvidenceOut,
    FixtureSeedOut,
    SearchTaskOut,
)


def document_out(document: Document) -> DocumentOut:
    return DocumentOut(
        id=document.id,
        filename=document.filename,
        contentType=document.content_type,
        documentType=document.document_type.value,
        status=document.status.value,
        classificationReason=document.classification_reason,
    )


def evidence_out(evidence: Evidence) -> EvidenceOut:
    return EvidenceOut(
        id=evidence.id,
        fieldName=evidence.field_name,
        value=evidence.value,
        rawText=evidence.raw_text,
        sourceFile=evidence.source_file,
        page=evidence.page,
        sheet=evidence.sheet,
        row=evidence.row,
        column=evidence.column,
        inferred=evidence.inferred,
        extractor=evidence.extractor,
    )


def fixture_seed_out(fixture: Fixture) -> FixtureSeedOut:
    confidence = fixture.confidence or {}
    return FixtureSeedOut(
        fixtureId=fixture.id,
        tag=fixture.tag or "",
        manufacturerRaw=fixture.manufacturer_raw or "",
        manufacturerNormalized=fixture.manufacturer_normalized or "",
        modelNumberRaw=fixture.model_number_raw or "",
        modelNumberCleanGuess=fixture.model_number_clean_guess or "",
        description=fixture.description or "",
        quantity=fixture.quantity,
        technicalAttributes=fixture.technical_attributes or {},
        contacts=fixture.contacts or [],
        sourceEvidence=[evidence_out(item) for item in fixture.evidence],
        confidence=ConfidenceOut(
            requiredFields=confidence.get("requiredFields", 0),
            modelConfidence=confidence.get("modelConfidence", 0),
            quantityConfidence=confidence.get("quantityConfidence", 0),
            overall=confidence.get("overall", 0),
        ),
        status=fixture.status.value,
        searchHints=fixture.search_hints or [],
    )


def search_task_out(task: SearchTask) -> SearchTaskOut:
    return SearchTaskOut(
        id=task.id,
        fixtureId=task.fixture_id,
        status=task.status.value,
        payload=FixtureSeedOut.model_validate(task.payload),
    )

