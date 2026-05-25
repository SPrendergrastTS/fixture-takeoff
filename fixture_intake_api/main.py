from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from sqlalchemy.orm import Session, selectinload

from fixture_intake_api.db.models import Document, Fixture, FixtureStatus, SearchTask
from fixture_intake_api.db.session import get_db, init_db
from fixture_intake_api.schemas import CreateSearchTasksRequest, DocumentOut, ExtractionResult, FixtureSeedOut, SearchTaskOut
from fixture_intake_api.services.document_intake import DocumentIntakeAgent
from fixture_intake_api.services.serializers import document_out, fixture_seed_out, search_task_out

app = FastAPI(title="Fixture Intelligence API", version="0.1.0")


@app.on_event("startup")
def on_startup() -> None:
    init_db()


@app.post("/documents/upload", response_model=DocumentOut)
async def upload_document(file: UploadFile = File(...), db: Session = Depends(get_db)) -> DocumentOut:
    suffix = (file.filename or "").lower().rsplit(".", 1)[-1]
    if suffix not in {"pdf", "xlsx", "xlsm", "xls"}:
        raise HTTPException(status_code=400, detail="Only PDF and Excel files are supported.")
    document = await DocumentIntakeAgent(db).save_upload(file)
    return document_out(document)


@app.get("/documents", response_model=list[ExtractionResult])
def list_documents(db: Session = Depends(get_db)) -> list[ExtractionResult]:
    documents = (
        db.query(Document)
        .options(selectinload(Document.fixtures).selectinload(Fixture.evidence))
        .order_by(Document.updated_at.desc())
        .limit(8)
        .all()
    )
    return [
        ExtractionResult(
            document=document_out(document),
            fixtures=[fixture_seed_out(fixture) for fixture in document.fixtures],
        )
        for document in documents
    ]


@app.post("/documents/{document_id}/extract", response_model=ExtractionResult)
def extract_document(document_id: str, db: Session = Depends(get_db)) -> ExtractionResult:
    document = _get_document(db, document_id)
    fixtures = DocumentIntakeAgent(db).extract_document(document)
    return ExtractionResult(
        document=document_out(document),
        fixtures=[fixture_seed_out(fixture) for fixture in fixtures],
    )


@app.get("/documents/{document_id}/fixtures", response_model=list[FixtureSeedOut])
def list_document_fixtures(document_id: str, db: Session = Depends(get_db)) -> list[FixtureSeedOut]:
    _get_document(db, document_id)
    fixtures = (
        db.query(Fixture)
        .options(selectinload(Fixture.evidence))
        .filter(Fixture.document_id == document_id)
        .all()
    )
    return [fixture_seed_out(fixture) for fixture in fixtures]


@app.get("/fixtures/{fixture_id}", response_model=FixtureSeedOut)
def get_fixture(fixture_id: str, db: Session = Depends(get_db)) -> FixtureSeedOut:
    return fixture_seed_out(_get_fixture(db, fixture_id))


@app.post("/fixtures/{fixture_id}/approve-for-search", response_model=FixtureSeedOut)
def approve_for_search(fixture_id: str, db: Session = Depends(get_db)) -> FixtureSeedOut:
    fixture = _get_fixture(db, fixture_id)
    if fixture.status not in {FixtureStatus.ready_for_search, FixtureStatus.approved_for_search}:
        raise HTTPException(
            status_code=409,
            detail=f"Fixture status must be ready_for_search before approval; got {fixture.status.value}.",
        )
    fixture.status = FixtureStatus.approved_for_search
    db.commit()
    db.refresh(fixture)
    return fixture_seed_out(fixture)


@app.post("/search-tasks/create-from-fixtures", response_model=list[SearchTaskOut])
def create_search_tasks(
    request: CreateSearchTasksRequest, db: Session = Depends(get_db)
) -> list[SearchTaskOut]:
    tasks: list[SearchTask] = []
    for fixture_id in request.fixtureIds:
        fixture = _get_fixture(db, fixture_id)
        if fixture.status not in {FixtureStatus.ready_for_search, FixtureStatus.approved_for_search}:
            raise HTTPException(
                status_code=409,
                detail=f"Fixture {fixture_id} is not ready for search.",
            )
        task = SearchTask(fixture_id=fixture.id, payload=fixture_seed_out(fixture).model_dump())
        db.add(task)
        tasks.append(task)
    db.commit()
    for task in tasks:
        db.refresh(task)
    return [search_task_out(task) for task in tasks]


def _get_document(db: Session, document_id: str) -> Document:
    document = db.query(Document).filter(Document.id == document_id).first()
    if not document:
        raise HTTPException(status_code=404, detail="Document not found.")
    return document


def _get_fixture(db: Session, fixture_id: str) -> Fixture:
    fixture = (
        db.query(Fixture)
        .options(selectinload(Fixture.evidence))
        .filter(Fixture.id == fixture_id)
        .first()
    )
    if not fixture:
        raise HTTPException(status_code=404, detail="Fixture not found.")
    return fixture
