import { classifyDocumentFile } from "@/lib/services/fixture-intake/file-classifier";
import { extractExcelDocument } from "@/lib/services/fixture-intake/excel-extractor";
import { detectFixtureCandidatesFromExtractions } from "@/lib/services/fixture-intake/fixture-candidate-detector";
import { attachPdfEvidenceHighlights } from "@/lib/services/fixture-intake/attach-evidence-highlights";
import { enrichCandidatesFromScheduleDescription } from "@/lib/services/fixture-intake/description-enricher";
import { normalizeFixtureCandidates } from "@/lib/services/fixture-intake/normalize-fixture-attributes.service";
import { validateFixtureCandidates } from "@/lib/services/fixture-intake/fixture-validator";
import { buildFixtureHandoffPackage } from "@/lib/services/fixture-intake/handoff-builder";
import { extractPdfDocument } from "@/lib/services/fixture-intake/pdf-extractor";
import type {
  DocumentFileInput,
  ExcelExtractionUnit,
  FixtureContact,
  FixtureHandoffPackage,
  PdfExtractionUnit,
} from "@/lib/services/fixture-intake/types";

export type FixtureDocumentIntakeInput = {
  projectId?: string;
  files: DocumentFileInput[];
};

export async function runFixtureDocumentIntake(
  input: FixtureDocumentIntakeInput
): Promise<FixtureHandoffPackage> {
  const warnings: string[] = [];
  const pdfUnits: PdfExtractionUnit[] = [];
  const excelUnits: ExcelExtractionUnit[] = [];

  for (const file of input.files) {
    const mime = file.mimeType.toLowerCase();
    const name = file.filename.toLowerCase();
    try {
      if (mime.includes("pdf") || name.endsWith(".pdf")) {
        pdfUnits.push(await extractPdfDocument(file));
        continue;
      }
      if (
        mime.includes("spreadsheet") ||
        mime.includes("excel") ||
        name.endsWith(".csv") ||
        name.endsWith(".tsv") ||
        name.endsWith(".xlsx") ||
        name.endsWith(".xls")
      ) {
        const unit = await extractExcelDocument(file);
        if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
          warnings.push(
            `XLSX parser not enabled for ${file.filename} — export CSV or add Excel parser hook`
          );
        }
        excelUnits.push(unit);
        continue;
      }
      warnings.push(`Unsupported file type for intake: ${file.filename} (${file.mimeType})`);
    } catch (error) {
      warnings.push(
        `Failed to extract ${file.filename}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  const sourceDocuments = input.files.map((file) => {
    const pdf = pdfUnits.find((u) => u.fileId === file.id);
    const excel = excelUnits.find((u) => u.fileId === file.id);
    return classifyDocumentFile(file, pdf ?? excel);
  });

  const rawCandidates = detectFixtureCandidatesFromExtractions({
    files: input.files,
    pdfUnits,
    excelUnits,
  });

  let candidatesWithHighlights = rawCandidates;
  try {
    candidatesWithHighlights = await attachPdfEvidenceHighlights(rawCandidates, input.files);
  } catch {
    // Row highlights are optional — extraction still succeeds; UI can fetch on demand.
  }

  const candidates = normalizeFixtureCandidates(
    enrichCandidatesFromScheduleDescription(candidatesWithHighlights)
  );

  const { fixtures, warnings: validationWarnings } = validateFixtureCandidates(candidates);
  const globalContacts = collectGlobalContacts(pdfUnits, excelUnits);

  return buildFixtureHandoffPackage({
    projectId: input.projectId,
    sourceDocuments,
    fixtures,
    globalContacts,
    warnings: [...warnings, ...validationWarnings],
  });
}

function collectGlobalContacts(
  pdfUnits: Array<{ contacts: FixtureContact[] }>,
  excelUnits: Array<{ contacts: FixtureContact[] }>
): FixtureContact[] {
  const out: FixtureContact[] = [];
  const seen = new Set<string>();
  for (const unit of [...pdfUnits, ...excelUnits]) {
    for (const contact of unit.contacts) {
      const key = contact.email ?? contact.phone ?? contact.domain ?? "";
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(contact);
    }
  }
  return out;
}

export type {
  DocumentFile,
  DocumentFileInput,
  FixtureCandidate,
  FixtureHandoffPackage,
} from "@/lib/services/fixture-intake/types";
