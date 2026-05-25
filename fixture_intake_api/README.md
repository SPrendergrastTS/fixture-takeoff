# Fixture Intelligence API MVP

Python/FastAPI backend for the Document Intake Agent. It accepts PDF and Excel uploads, classifies the document, extracts fixture seed candidates, preserves field evidence, scores confidence, and creates JSON payloads for a later Spec Searcher Agent.

## Run

```bash
python -m venv .venv-fixture-intake
source .venv-fixture-intake/bin/activate
pip install -r requirements-fixture-intake.txt
uvicorn fixture_intake_api.main:app --reload --port 8000
```

Open `http://localhost:8000/docs`.

By default the API uses SQLite at `fixture_intake.db`. Set `FIXTURE_INTELLIGENCE_DATABASE_URL` to a Postgres SQLAlchemy URL when Postgres is available.

## Endpoints

- `POST /documents/upload`
- `POST /documents/{document_id}/extract`
- `GET /documents/{document_id}/fixtures`
- `GET /fixtures/{fixture_id}`
- `POST /fixtures/{fixture_id}/approve-for-search`
- `POST /search-tasks/create-from-fixtures`

## Extraction Rules

- Manufacturer, model number, and attributes are never invented.
- Inferred values must be marked with `inferred: true`; deterministic MVP extraction currently avoids inference.
- Missing tag/manufacturer/model yields `missing_required_data`.
- Conflicting evidence for required fields yields `conflicting_data`.
- Required fields with evidence yields `ready_for_search` when confidence clears threshold.
- Quantity confidence is scored separately from model confidence.
- Contacts and emails are preserved as search hints only, not proof of manufacturer website.

## Tests

```bash
pytest
```

