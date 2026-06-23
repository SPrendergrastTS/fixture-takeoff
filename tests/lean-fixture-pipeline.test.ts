import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import type { DocumentFileInput } from "@/lib/services/fixture-intake/types";
import { buildLeanExtractionThinkingSteps } from "@/schemas/fixtureSchedule";
import {
  buildLeanFixturePreview,
  buildSpecSearchInputs,
  mapCandidateToLineDraft,
} from "@/lib/services/leanFixturePipeline.service";
import {
  isLeanFixturePipelineEnabled,
  LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE,
} from "@/lib/services/fixturePipelineMode.service";
import { runSpecSearcher } from "@/lib/services/spec-searcher/searcher-agent";
import { toPdfUint8Array } from "@/lib/services/fixtureSchedulePdf.service";

const SCHEDULE_CSV = `TYPE,MANUFACTURER,MODEL #,DESCRIPTION,QTY,VOLTAGE
L1,Lithonia,CPX 2X4 ALO8 SWW7,2x4 LED flat panel,42,MVOLT`;

function csvFile(id: string, filename: string, content: string): DocumentFileInput {
  return {
    id,
    filename,
    mimeType: "text/csv",
    uploadedAt: new Date().toISOString(),
    content: Buffer.from(content, "utf8"),
  };
}

describe("lean fixture pipeline", () => {
  it("is enabled by default unless LEAN_FIXTURE_PIPELINE=0", () => {
    const previous = process.env.LEAN_FIXTURE_PIPELINE;
    delete process.env.LEAN_FIXTURE_PIPELINE;
    expect(isLeanFixturePipelineEnabled()).toBe(true);
    process.env.LEAN_FIXTURE_PIPELINE = "0";
    expect(isLeanFixturePipelineEnabled()).toBe(false);
    if (previous === undefined) delete process.env.LEAN_FIXTURE_PIPELINE;
    else process.env.LEAN_FIXTURE_PIPELINE = previous;
  });

  it("maps intake + spec-search into preview lines", async () => {
    const handoff = await runFixtureDocumentIntake({
      projectId: "lean-test",
      files: [csvFile("f1", "schedule.csv", SCHEDULE_CSV)],
    });
    const search = await runSpecSearcher({
      projectId: "lean-test",
      fixtures: buildSpecSearchInputs(handoff),
      options: {
        fastBatchMode: true,
        maxHeadlessPdfAttempts: 0,
        requireOfficialSource: false,
        useOpenAiWebSearchFallback: false,
      },
    });
    const preview = buildLeanFixturePreview({ handoff, search });

    expect(preview.version).toBe(1);
    expect(preview.lines.length).toBeGreaterThanOrEqual(1);
    expect(preview.warnings.some((w) => w.includes("Lean fixture pipeline active"))).toBe(true);

    const l1 = preview.lines.find((line) => line.tag === "L1");
    expect(l1?.manufacturer).toBe("Lithonia");
    expect(l1?.model).toContain("CPX");
  });

  it("assigns synthetic tags for rows missing TYPE", () => {
    const line = mapCandidateToLineDraft(
      {
        id: "c1",
        locations: [],
        drawingRefs: [],
        technicalAttributes: {},
        contacts: [],
        images: [],
        evidence: [],
        conflicts: [],
        missingRequiredFields: ["tag"],
        confidence: 0.4,
        status: "needs_user_review",
        searchHints: [],
      },
      2
    );
    expect(line.tag).toBe("ROW-3");
  });

  it("documents legacy disable message", () => {
    expect(LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE).toContain("LEAN_FIXTURE_PIPELINE=0");
  });

  it("coerces Node Buffer to Uint8Array for pdf.js", () => {
    const buf = Buffer.from([1, 2, 3, 4]);
    const u8 = toPdfUint8Array(buf);
    expect(u8).toBeInstanceOf(Uint8Array);
    expect(u8.byteLength).toBe(4);
  });

  it("builds lean agent thinking steps from pipeline step keys", () => {
    const steps = buildLeanExtractionThinkingSteps(
      "spec-search:resolve:L1",
      "running",
      ["intake"],
      {
        tags: ["L1", "L2"],
        total: 2,
        fixturePhases: { L1: "searching", L2: "pending" },
        activeTag: "L1",
        fixtureDetails: { L1: "Planning OEM search queries…" },
      }
    );
    expect(steps.some((s) => s.id === "intake" && s.state === "done")).toBe(true);
    expect(steps.some((s) => s.id === "spec-search" && s.state === "active")).toBe(true);
    const specSearch = steps.find((s) => s.id === "spec-search");
    expect(specSearch?.children?.some((c) => c.label.includes("L1"))).toBe(true);
  });

  it("keeps spec-search pending after extract-only completion", () => {
    const steps = buildLeanExtractionThinkingSteps("done:ready", "succeeded", ["intake"], null);
    expect(steps.find((s) => s.id === "intake")?.state).toBe("done");
    expect(steps.find((s) => s.id === "spec-search")).toBeUndefined();
  });

  it("marks both phases done after full pipeline completion", () => {
    const steps = buildLeanExtractionThinkingSteps(
      "done:ready",
      "succeeded",
      ["intake", "spec-search"],
      null
    );
    expect(steps.find((s) => s.id === "intake")?.state).toBe("done");
    expect(steps.find((s) => s.id === "spec-search")?.state).toBe("done");
  });
});
