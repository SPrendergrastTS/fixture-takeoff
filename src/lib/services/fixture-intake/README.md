# Fixture Document Intake Agent

Vision-first backend module that ingests uploaded construction/project files and produces an evidence-backed **fixture seed package** for downstream agents.

## Workbench Flow

| Agent | Trigger | Service |
|-------|---------|---------|
| **1 - Extract** | Auto on upload | `runFixtureDocumentIntake` |
| **2 - Resolve spec + model** | User button (all / selected / row) | `runFixtureIntakeOemResolution` via `/api/fixture-intake/oem-resolve/run` |

`/api/fixture-intake/spec-find/run` and `/api/fixture-intake/model-configure/run` still exist as lower-level troubleshooting endpoints. New user-facing work should prefer the unified OEM resolver so spec sheet lookup, model validation, configurator mirrors, and evidence stay in one flow.

Uploaded bids use the same resolver after extraction through `uploadLocalBidDocument` and are compared with project spec fixtures by `buildBidDocumentComparison`. Batch bid uploads accept PDF, CSV, and TSV files today; they use the same single-file path per file and return per-file status so a failed bid does not hide successful uploads from the comparison view.

## Purpose

Users upload messy project files: lighting/fixture schedules, RCPs, quotes, submittals, Excel takeoffs, and spec books. This agent:

1. Classifies each file
2. Extracts text/tables from PDF and CSV/TSV
3. Vision-reads fixture zones when OpenAI is configured (`intake-vision-pipeline.ts`)
4. Falls back to deterministic table parsing
5. Validates and flags conflicts
6. Emits a structured handoff package with search hints

## Location

`src/lib/services/fixture-intake/`

## Entry Point

```typescript
import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";

const pkg = await runFixtureDocumentIntake({
  projectId: "proj-1",
  files: [{ id, filename, mimeType, uploadedAt, content: bytes }],
});
```

## Inputs

- `DocumentFileInput[]` with optional `content` bytes (tests/API) or `localPath`
- Supported today: PDF, CSV, TSV
- XLSX: stub - returns warning; export CSV or plug Excel parser

## Outputs

`FixtureHandoffPackage`:

- `sourceDocuments` - per-file classification + confidence
- `fixtures[]` - `FixtureCandidate` rows with evidence
- `globalContacts` - emails/domains found in files
- `manufacturerDomainHints`
- `extractionSummary`, `warnings`, `needsReview`

## Evidence Rule

**No final value without evidence.** Each populated field should have a `FixtureEvidence` record with source file, page/sheet/row/column, raw text snippet, and confidence.

## Validation Statuses

| Status | Meaning |
|---|---|
| `ready_for_search` | tag + manufacturer + model present |
| `missing_required_data` | missing tag/manufacturer/model |
| `conflicting_data` | duplicate tag with conflicting mfr/model |
| `likely_duplicate` | duplicate tag, same data |
| `needs_user_review` | other conflicts |
| `low_confidence_extraction` | low confidence score |

## Current Limitations

- Excel `.xlsx` parser not wired (export CSV or add Excel parser hook)
- Vision intake requires Azure Key Vault OpenAI credentials and a readable PDF text layer for zone anchoring
- RCP tag counting is stubbed (tags from page text only)

## Future Work

- OCR for scanned PDFs without text layers
- Drawing tag counting on RCP pages
- SheetJS/ExcelJS adapter for `.xlsx`
- Live per-bid progress reporting for batch bid uploads

## Downstream Contract

**Spec find agent** consumes `FixtureHandoffPackage.fixtures` mapped to `SpecSearchInput`:

- `manufacturerRaw` / `manufacturerNormalized`
- `modelNumberRaw` / `modelNumberCleanGuess`
- `searchHints`
- `evidence`
- `manufacturerDomainHints` (package level)

**Unified OEM resolver** consumes the same fixtures and emits spec-find results, model-configure results, and configurator mirrors. The lower-level model configure agent still consumes `SpecFindResult` + the same seed fields.
