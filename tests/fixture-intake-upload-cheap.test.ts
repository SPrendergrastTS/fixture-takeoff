import { mkdtemp, readFile, rm } from "node:fs/promises";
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

describe("fixture intake upload", () => {
  it("saves project context files as pending metadata without parsing PDFs", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "takeoff-upload-cheap-"));
    tempRoots.push(tempRoot);
    vi.stubEnv("LOCALAPPDATA", tempRoot);
    vi.resetModules();

    const { uploadLocalIntakeProject } = await import(
      "@/lib/services/fixture-intake-local/intake-api.service"
    );
    const { takeoffStoragePath } = await import(
      "@/lib/services/local-storage-root.service"
    );

    const fakePdf = new File([Buffer.from("%PDF-1.4\n% schedule shell\n")], "schedule.pdf", {
      type: "application/pdf",
    });
    const doc = await uploadLocalIntakeProject([fakePdf], { projectName: "Upload cheap" });

    const manifestPath = path.join(
      takeoffStoragePath("fixture-intake", "project-context"),
      doc.id,
      "manifest.json"
    );
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      files: Array<{
        analyzedAt: string | null;
        contextLineCount: number;
        extractedTextLength: number;
        extractionStatus: string;
      }>;
    };

    expect(manifest.files).toHaveLength(1);
    expect(manifest.files[0]).toMatchObject({
      analyzedAt: null,
      contextLineCount: 0,
      extractedTextLength: 0,
      extractionStatus: "pending",
    });
  });

  it("writes bid file context from the normal bid extraction pass", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "takeoff-bid-context-"));
    tempRoots.push(tempRoot);
    vi.stubEnv("LOCALAPPDATA", tempRoot);
    vi.resetModules();

    const { uploadLocalIntakeDocument } = await import(
      "@/lib/services/fixture-intake-local/intake-api.service"
    );
    const { uploadLocalBidDocument } = await import(
      "@/lib/services/fixture-intake-local/bid-api.service"
    );
    const { listLocalBidFileGroupsFast } = await import(
      "@/lib/services/fixture-intake-local/bid-files-read.service"
    );

    const spec = await uploadLocalIntakeDocument(
      new File(["Tag,Manufacturer,Model\nL1,WE-EF,139-2512"], "schedule.csv", {
        type: "text/csv",
      }),
      { projectName: "Bid context" }
    );
    await uploadLocalBidDocument(
      spec.id,
      new File(
        [
          [
            "Tag,Manufacturer,Model,Qty,Description,Unit Price",
            "L1,Selux,SX 963 90-9,1,Olivo Grande Gobo Universal Luminaire,21.00",
          ].join("\n"),
        ],
        "selux-bid.csv",
        { type: "text/csv" }
      ),
      { resolveOem: false }
    );

    const bidFiles = await listLocalBidFileGroupsFast(spec.id);
    const [file] = bidFiles.groups.flatMap((group) => group.files);

    expect(file).toMatchObject({
      filename: "selux-bid.csv",
      source: "context",
    });
    expect(file?.contextLineCount).toBeGreaterThan(0);
  });

  it("refreshes a linked bid document and exposes bid file metadata", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "takeoff-bid-refresh-"));
    tempRoots.push(tempRoot);
    vi.stubEnv("LOCALAPPDATA", tempRoot);
    vi.resetModules();

    const { uploadLocalIntakeDocument } = await import(
      "@/lib/services/fixture-intake-local/intake-api.service"
    );
    const { getLocalBidComparison } = await import(
      "@/lib/services/fixture-intake-local/bid-api.service"
    );
    const { startFixtureIntakeRun } = await import(
      "@/lib/services/fixture-intake-local/intake-run-orchestrator.service"
    );
    const { upsertPersistedBidLink } = await import(
      "@/lib/services/fixture-intake-local/bid-persistence.service"
    );
    const { listLocalBidFileGroupsFast } = await import(
      "@/lib/services/fixture-intake-local/bid-files-read.service"
    );

    const spec = await uploadLocalIntakeDocument(
      new File(["Tag,Manufacturer,Model\nL1,WE-EF,139-2512"], "schedule.csv", {
        type: "text/csv",
      }),
      { projectName: "Bid refresh" }
    );
    const bid = await uploadLocalIntakeDocument(
      new File(
        [
          [
            "Tag,Manufacturer,Model,Qty,Description,Unit Price",
            "L1,Selux,SX 963 90-9,1,Olivo Grande Gobo Universal Luminaire,21.00",
          ].join("\n"),
        ],
        "legacy-selux-bid.csv",
        { type: "text/csv" }
      ),
      { projectName: "Legacy bid" }
    );
    await upsertPersistedBidLink({
      specDocumentId: spec.id,
      bidDocumentId: bid.id,
      uploadedAt: new Date().toISOString(),
      vendorName: "Selux",
      fixtureDecisions: {},
    });

    const result = await startFixtureIntakeRun(
      {
        targetKind: "bid",
        mode: "refresh",
        projectDocumentId: spec.id,
        bidDocumentId: bid.id,
        resolveOem: false,
      },
      { awaitCompletion: true }
    );
    const comparison = await getLocalBidComparison(spec.id);
    const bidFiles = await listLocalBidFileGroupsFast(spec.id);
    const [file] = bidFiles.groups.flatMap((group) => group.files);

    expect(result.run.status).toBe("succeeded");
    expect(result.payload?.kind).toBe("bid");
    expect(result.payload?.kind === "bid" ? result.payload.extraction.fixtures.length : 0).toBeGreaterThan(0);
    expect(comparison.bids[0]?.summary.totalFixtures).toBeGreaterThan(0);
    expect(file).toMatchObject({
      filename: "legacy-selux-bid.csv",
      source: "document",
      contextLineCount: null,
    });
  });

  it("deletes linked child bid documents when deleting a parent project", async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "takeoff-delete-cascade-"));
    tempRoots.push(tempRoot);
    vi.stubEnv("LOCALAPPDATA", tempRoot);
    vi.resetModules();

    const {
      deleteLocalIntakeDocument,
      getLocalIntakeDocumentResult,
      listLocalIntakeDocuments,
      uploadLocalIntakeDocument,
    } = await import("@/lib/services/fixture-intake-local/intake-api.service");
    const { upsertPersistedBidLink } = await import(
      "@/lib/services/fixture-intake-local/bid-persistence.service"
    );

    const parent = await uploadLocalIntakeDocument(
      new File([Buffer.from("parent")], "project.pdf", { type: "application/pdf" }),
      { projectName: "Parent project" }
    );
    const child = await uploadLocalIntakeDocument(
      new File([Buffer.from("child")], "project.pdf", { type: "application/pdf" }),
      { projectName: "Linked bid child" }
    );

    await upsertPersistedBidLink({
      specDocumentId: parent.id,
      bidDocumentId: child.id,
      uploadedAt: new Date().toISOString(),
      vendorName: "Bid child",
      fixtureDecisions: {},
    });

    await deleteLocalIntakeDocument(parent.id);

    await expect(getLocalIntakeDocumentResult(child.id)).rejects.toMatchObject({
      status: 404,
    });
    const remainingIds = new Set(
      (await listLocalIntakeDocuments()).map((item) => item.document.id)
    );
    expect(remainingIds.has(parent.id)).toBe(false);
    expect(remainingIds.has(child.id)).toBe(false);
  });
});
