import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { rethrowIfKeyVaultSecretError } from "@/lib/services/keyVault.service";
import { PdfPageRenderCache } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
import { loadPdfPageItems } from "@/lib/services/fixtureScheduleAgent/pdfTextItems.service";
import {
  extractZoneText,
  inferRowZoneForTagOnPage,
} from "@/lib/services/fixtureScheduleAgent/zones";
import { readFixtureZone } from "@/lib/services/fixtureScheduleAgent/visionRead.service";
import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";
import type {
  DocumentFileInput,
  FixtureCandidate,
  PdfExtractionUnit,
} from "@/lib/services/fixture-intake/types";
import type { ZoneReading } from "@/schemas/fixtureScheduleAgent";

const VISION_READ_CONCURRENCY = 6;

export type IntakeVisionPipelineResult = {
  candidates: FixtureCandidate[];
  warnings: string[];
  usedVision: boolean;
};

export async function runIntakeVisionPipeline(input: {
  files: DocumentFileInput[];
  pdfUnits: PdfExtractionUnit[];
  deterministicCandidates: FixtureCandidate[];
  onStep?: (step: string) => void | Promise<void>;
}): Promise<IntakeVisionPipelineResult> {
  const pdfFiles = input.files.filter((file) => {
    const name = file.filename.toLowerCase();
    return file.content && (file.mimeType.includes("pdf") || name.endsWith(".pdf"));
  });

  if (pdfFiles.length === 0 || input.deterministicCandidates.length === 0) {
    return {
      candidates: input.deterministicCandidates,
      warnings: [],
      usedVision: false,
    };
  }

  await input.onStep?.("intake:vision-read");

  const warnings: string[] = [];
  const byId = new Map(input.deterministicCandidates.map((candidate) => [candidate.id, { ...candidate }]));
  const renderCache = new PdfPageRenderCache();
  let tempDir: string | null = null;
  let usedVision = false;

  try {
    tempDir = await mkdtemp(join(tmpdir(), "takeoff-intake-vision-"));

    for (const file of pdfFiles) {
      const unit = input.pdfUnits.find((entry) => entry.fileId === file.id);
      if (!unit) continue;

      const storedPath = join(tempDir, file.filename.replace(/[^\w.-]+/g, "_") || "upload.pdf");
      await writeFile(storedPath, file.content!);

      const fileCandidates = input.deterministicCandidates.filter((candidate) =>
        candidate.evidence.some((item) => item.sourceFileId === file.id)
      );

      const pageNumbers = [
        ...new Set(
          fileCandidates
            .map(
              (candidate) =>
                candidate.evidence.find((item) => item.pageNumber != null)?.pageNumber ??
                unit.pages.find((page) => page.tableTsv.trim())?.pageNumber
            )
            .filter((pageNumber): pageNumber is number => pageNumber != null)
        ),
      ];

      if (pageNumbers.length === 0) continue;

      const pageItems = await loadPdfPageItems(storedPath, pageNumbers, renderCache).catch((error) => {
        warnings.push(
          `Vision intake skipped ${file.filename}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return null;
      });
      if (!pageItems) continue;
      usedVision = true;

      const pagesByNumber = new Map(pageItems.map((page) => [page.pageNumber, page]));

      await mapWithConcurrency(fileCandidates, VISION_READ_CONCURRENCY, async (candidate) => {
        const tag = candidate.tag?.trim();
        if (!tag) return;

        const evidencePage =
          candidate.evidence.find((item) => item.pageNumber != null)?.pageNumber ??
          unit.pages.find((page) => page.tableTsv.trim())?.pageNumber;
        if (!evidencePage) return;

        const page = pagesByNumber.get(evidencePage);
        if (!page) return;

        const rect = inferRowZoneForTagOnPage(page, tag);
        if (!rect) return;

        const zoneText = extractZoneText(rect, page.items);
        const vision = await readFixtureZone({
          storedPath,
          expectedTag: tag,
          rects: [rect],
          evidenceTsv: zoneText.tsv,
          evidenceRawText: zoneText.rawText,
          groundingManufacturer: candidate.manufacturerRaw,
          groundingProductName: candidate.description,
          groundingModel: candidate.modelNumberRaw,
          renderCache,
        });

        if (vision.source === "table_parse" && !hasRichReading(vision.reading)) {
          return;
        }

        mergeVisionReadingIntoCandidate(byId.get(candidate.id)!, vision.reading, file.filename);
      });
    }

    await input.onStep?.("intake:reconcile");

    const reconciled = [...byId.values()].map((candidate) => reconcileCandidateConfidence(candidate));
    return {
      candidates: reconciled,
      warnings,
      usedVision,
    };
  } catch (error) {
    rethrowIfKeyVaultSecretError(error);
    throw new Error(
      `Vision intake failed: ${error instanceof Error ? error.message : String(error)}`
    );
  } finally {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

function hasRichReading(reading: ZoneReading): boolean {
  return Boolean(
    reading.manufacturer?.trim() ||
      reading.model?.trim() ||
      reading.productName?.trim() ||
      reading.observations.length > 0
  );
}

function mergeVisionReadingIntoCandidate(
  candidate: FixtureCandidate,
  reading: ZoneReading,
  sourceFile: string
): void {
  const sourceFileId = candidate.evidence[0]?.sourceFileId ?? "";
  const pageNumber = reading.pageNumber ?? candidate.evidence[0]?.pageNumber ?? null;

  if (reading.manufacturer?.trim()) {
    candidate.manufacturerRaw = reading.manufacturer.trim();
    candidate.evidence = appendEvidence(candidate.evidence, {
      field: "manufacturerRaw",
      value: reading.manufacturer.trim(),
      sourceFileId,
      sourceFileName: sourceFile,
      pageNumber: pageNumber ?? undefined,
      evidenceText: reading.manufacturer.trim(),
      confidence: 0.9,
    });
  }

  if (reading.model?.trim()) {
    candidate.modelNumberRaw = reading.model.trim();
    candidate.evidence = appendEvidence(candidate.evidence, {
      field: "modelNumberRaw",
      value: reading.model.trim(),
      sourceFileId,
      sourceFileName: sourceFile,
      pageNumber: pageNumber ?? undefined,
      evidenceText: reading.model.trim(),
      confidence: 0.9,
    });
  }

  if (reading.productName?.trim() && !candidate.description?.trim()) {
    candidate.description = reading.productName.trim();
  }

  for (const observation of reading.observations) {
    const label = observation.label.trim();
    const value = observation.value.trim();
    if (!label || !value) continue;
    candidate.evidence = appendEvidence(candidate.evidence, {
      field: label,
      value,
      sourceFileId,
      sourceFileName: sourceFile,
      pageNumber: pageNumber ?? undefined,
      evidenceText: `${label}: ${value}`,
      confidence: 0.85,
    });
  }

  candidate.confidence = Math.max(candidate.confidence, 0.82);
  candidate.searchHints = [
    ...new Set([
      ...candidate.searchHints,
      ...(reading.manufacturer ? [reading.manufacturer] : []),
      ...(reading.model ? [reading.model.split(/\s+/).slice(0, 3)] : []),
    ].flat()),
  ];
}

function reconcileCandidateConfidence(candidate: FixtureCandidate): FixtureCandidate {
  const hasVisionEvidence = candidate.evidence.some((item) =>
    /vision-intake|vision/i.test(item.evidenceText)
  );
  if (hasVisionEvidence && candidate.tag && candidate.manufacturerRaw) {
    candidate.status =
      candidate.status === "missing_required_data" && candidate.modelNumberRaw
        ? "ready_for_search"
        : candidate.status;
    candidate.confidence = Math.max(candidate.confidence, 0.85);
  }
  return candidate;
}

async function mapWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      if (current != null) await worker(current);
    }
  });
  await Promise.all(runners);
}
