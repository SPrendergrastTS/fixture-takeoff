import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";

const BPR_PDF = "./storage/fixture-intake/uploads/2f6b8e64-80ad-4923-84ce-93944d4ea315.pdf";

describe("BPR evidence highlights", () => {
  it("attaches one source region highlight on tag evidence", async () => {
    const bytes = await readFile(BPR_PDF);
    const pkg = await runFixtureDocumentIntake({
      files: [
        {
          id: "bpr",
          filename: "bpr.pdf",
          mimeType: "application/pdf",
          uploadedAt: new Date().toISOString(),
          content: Uint8Array.from(bytes),
        },
      ],
    });

    const l1 = pkg.fixtures.find((f) => f.tag === "L1");
    expect(l1).toBeDefined();

    const highlighted = l1!.evidence.filter((item) => item.highlight);
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]?.field).toBe("tag");
    expect(highlighted[0]!.highlight!.height).toBeGreaterThan(0.02);
    expect(highlighted[0]!.highlight!.width).toBeGreaterThan(0.05);
  });
});
