from pathlib import Path


class OcrProvider:
    def extract_text(self, path: Path) -> str:
        raise NotImplementedError("OCR provider is not configured for this MVP.")


class NoopOcrProvider(OcrProvider):
    def extract_text(self, path: Path) -> str:
        return ""

