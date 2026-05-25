from pathlib import Path

from fixture_intake_api.services.types import CandidateFixture


class OpenAIStructuredExtractor:
    """Optional structured-output extractor hook for future agentic extraction."""

    def __init__(self, api_key: str | None, model: str) -> None:
        self.api_key = api_key
        self.model = model

    def extract_fixture_candidates(self, raw_text: str, source_file: Path) -> list[CandidateFixture]:
        if not self.api_key:
            return []
        raise NotImplementedError(
            "OpenAI structured extraction is intentionally a placeholder in the MVP."
        )

