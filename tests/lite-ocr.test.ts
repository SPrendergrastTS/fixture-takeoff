import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  renderPdfPagesFromBytes: vi.fn(async () => []),
}));

vi.mock("@/lib/services/fixtureScheduleAgent/pdfPageRender.service", () => ({
  pngBufferToDataUrl: vi.fn(() => "data:image/png;base64,"),
  renderPdfPagesFromBytes: mocks.renderPdfPagesFromBytes,
}));

vi.mock("@/lib/services/openAiChat", () => ({
  DEFAULT_VISION_MODEL: "test-vision-model",
  chatCompletionJson: vi.fn(),
}));

import { runLitePdfOcr } from "@/lib/services/fixture-intake/lite-ocr.service";

describe("lite OCR", () => {
  it("copies Node buffers into plain Uint8Array data for pdf.js rendering", async () => {
    const pdfBytes = Buffer.from("%PDF-1.7\nfixture schedule");

    await runLitePdfOcr(pdfBytes, [1]);

    const renderedBytes = mocks.renderPdfPagesFromBytes.mock.calls[0]?.[0];
    expect(renderedBytes).toBeInstanceOf(Uint8Array);
    expect(Buffer.isBuffer(renderedBytes)).toBe(false);
    expect(Array.from(renderedBytes ?? [])).toEqual(Array.from(pdfBytes));
  });
});
