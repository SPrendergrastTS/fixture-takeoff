from pathlib import Path

from fastapi.testclient import TestClient
from openpyxl import Workbook

from fixture_intake_api.main import app


def test_upload_extract_and_create_search_task(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("FIXTURE_INTELLIGENCE_DATABASE_URL", f"sqlite:///{tmp_path / 'test.db'}")
    monkeypatch.setenv("FIXTURE_INTELLIGENCE_UPLOAD_DIR", str(tmp_path / "uploads"))

    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Tag", "Manufacturer", "Model", "Quantity"])
    sheet.append(["B2", "Cooper Lighting", "HALO-HLB6", 8])
    file_path = tmp_path / "fixtures.xlsx"
    workbook.save(file_path)

    with TestClient(app) as client:
        with file_path.open("rb") as handle:
            upload = client.post(
                "/documents/upload",
                files={
                    "file": (
                        "fixtures.xlsx",
                        handle,
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    )
                },
            )
        assert upload.status_code == 200
        document_id = upload.json()["id"]

        extracted = client.post(f"/documents/{document_id}/extract")
        assert extracted.status_code == 200
        fixture = extracted.json()["fixtures"][0]
        assert fixture["status"] == "ready_for_search"
        assert fixture["confidence"]["quantityConfidence"] > 0

        created = client.post(
            "/search-tasks/create-from-fixtures",
            json={"fixtureIds": [fixture["fixtureId"]]},
        )
        assert created.status_code == 200
        assert created.json()[0]["payload"]["modelNumberRaw"] == "HALO-HLB6"

