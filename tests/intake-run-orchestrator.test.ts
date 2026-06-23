import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const tempRoots: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  await Promise.all(
    tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  );
});

describe("fixture intake run orchestrator", () => {
  it("records and completes a project intake run", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "takeoff-intake-run-"));
    tempRoots.push(tempRoot);
    vi.stubEnv("LOCALAPPDATA", tempRoot);
    vi.resetModules();

    const { startFixtureIntakeRun, getIntakeRunStatus } = await import(
      "@/lib/services/fixture-intake-local/intake-run-orchestrator.service"
    );

    const result = await startFixtureIntakeRun(
      {
        targetKind: "project",
        mode: "intake",
        projectName: "Run test",
        files: [
          new File(
            ["Tag,Manufacturer,Model,Qty\nL1,WE-EF,139-2512,2"],
            "schedule.csv",
            { type: "text/csv", lastModified: 1 }
          ),
        ],
        resolveOem: false,
      },
      { awaitCompletion: true }
    );

    expect(result.run.status).toBe("succeeded");
    expect(result.document?.projectName).toBe("Run test");
    expect(result.payload?.kind).toBe("project");
    expect(result.payload?.extraction.fixtures.length).toBeGreaterThan(0);

    const status = await getIntakeRunStatus(result.run.id);
    expect(status.files).toHaveLength(1);
    expect(status.files[0]).toMatchObject({
      filename: "schedule.csv",
      extractionStatus: "accepted",
      role: "project",
    });
    expect(status.resultSummary).toMatchObject({
      fixtureCount: expect.any(Number),
    });
  });

  it("merges project refresh rows as updated, new, and stale", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "takeoff-refresh-run-"));
    tempRoots.push(tempRoot);
    vi.stubEnv("LOCALAPPDATA", tempRoot);
    vi.resetModules();

    const { startFixtureIntakeRun } = await import(
      "@/lib/services/fixture-intake-local/intake-run-orchestrator.service"
    );

    const initial = await startFixtureIntakeRun(
      {
        targetKind: "project",
        mode: "intake",
        projectName: "Refresh test",
        files: [
          new File(
            [
              [
                "Tag,Manufacturer,Model,Qty",
                "L1,WE-EF,139-2512,2",
                "L2,Selux,SX-100,1",
              ].join("\n"),
            ],
            "schedule.csv",
            { type: "text/csv", lastModified: 1 }
          ),
        ],
        resolveOem: false,
      },
      { awaitCompletion: true }
    );
    const documentId = initial.document?.id;
    expect(documentId).toBeTruthy();

    const refreshed = await startFixtureIntakeRun(
      {
        targetKind: "project",
        mode: "refresh",
        projectDocumentId: documentId!,
        files: [
          new File(
            [
              [
                "Tag,Manufacturer,Model,Qty",
                "L1,WE-EF,139-2512-REV,4",
                "L3,Gotham,EVO-6,3",
              ].join("\n"),
            ],
            "schedule-revision.csv",
            { type: "text/csv", lastModified: 2 }
          ),
        ],
        resolveOem: false,
      },
      { awaitCompletion: true }
    );

    expect(refreshed.payload?.kind).toBe("project");
    if (refreshed.payload?.kind !== "project") return;

    const fixtures = refreshed.payload.extraction.fixtures;
    const byTag = new Map(fixtures.map((fixture) => [fixture.tag, fixture]));

    expect(byTag.get("L1")?.modelNumberRaw).toContain("139-2512");
    expect(refreshState(byTag.get("L1"))).toBe("updated");
    expect(refreshState(byTag.get("L3"))).toBe("new");
    expect(refreshState(byTag.get("L2"))).toBe("stale");
    expect(refreshMeta(byTag.get("L2"))?.notSeenInLatestRun).toBe(true);
  });
});

function refreshState(fixture: { technicalAttributes: Record<string, unknown> } | undefined) {
  return refreshMeta(fixture)?.state;
}

function refreshMeta(fixture: { technicalAttributes: Record<string, unknown> } | undefined) {
  const value = fixture?.technicalAttributes.intakeRefresh;
  if (value && typeof value === "object") return value as Record<string, unknown>;
  if (typeof value !== "string") return null;
  return JSON.parse(value) as Record<string, unknown>;
}
