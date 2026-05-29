import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { extractScheduleProductImageBuffersFromPdfBytes } from "@/lib/services/fixtureSchedulePdfImages.service";

const BPR_PDF = "./storage/fixture-intake/uploads/2f6b8e64-80ad-4923-84ce-93944d4ea315.pdf";

describe("BPR schedule product images", () => {
  it("extracts embedded product photos for L1 from card layout schedule", async () => {
    const bytes = new Uint8Array(await readFile(BPR_PDF));

    const buffersByTag = await extractScheduleProductImageBuffersFromPdfBytes(
      bytes,
      [{ tag: "L1", sourcePageNumbers: [1] }],
      [1]
    );

    const l1Images = buffersByTag.get("L1");
    expect(l1Images?.length).toBeGreaterThan(0);
    expect(l1Images![0]!.length).toBeGreaterThan(500);
  });

  it("attaches scheduleProductImagePng during full intake", async () => {
    const bytes = new Uint8Array(await readFile(BPR_PDF));
    const pkg = await runFixtureDocumentIntake({
      files: [
        {
          id: "bpr",
          filename: "bpr.pdf",
          mimeType: "application/pdf",
          uploadedAt: new Date().toISOString(),
          content: bytes,
        },
      ],
    });

    const l1 = pkg.fixtures.find((fixture) => fixture.tag === "L1");
    expect(l1?.scheduleProductImagePng?.length).toBeGreaterThan(500);

    const withImages = pkg.fixtures.filter((f) => f.scheduleProductImagePng?.length);
    expect(withImages.length).toBeGreaterThanOrEqual(3);
  });
});
