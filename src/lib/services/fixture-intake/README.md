# Fixture Document Intake Agent

Deterministic backend module that ingests uploaded construction/project files and produces an evidence-backed **fixture seed package** for the Spec Searcher Agent.

## Purpose

Users upload messy project files: lighting/fixture schedules, RCPs, quotes, submittals, Excel takeoffs, and spec books. This agent:

1. Classifies each file
2. Extracts text/tables from PDF and CSV/TSV (Excel stub)
3. Detects fixture candidates
4. Validates and flags conflicts
5. Emits a structured handoff package with search hints

## Location

`src/lib/services/fixture-intake/`

## Entry point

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
- XLSX: stub — returns warning; export CSV or plug Excel parser

## Outputs

`FixtureHandoffPackage`:

- `sourceDocuments` — per-file classification + confidence
- `fixtures[]` — `FixtureCandidate` rows with evidence
- `globalContacts` — emails/domains found in files
- `manufacturerDomainHints`
- `extractionSummary`, `warnings`, `needsReview`

## Evidence rule

**No final value without evidence.** Each populated field should have a `FixtureEvidence` record with source file, page/sheet/row/column, raw text snippet, and confidence.

## Validation statuses

| Status | Meaning |
|---|---|
| `ready_for_search` | tag + manufacturer + model present |
| `missing_required_data` | missing tag/manufacturer/model |
| `conflicting_data` | duplicate tag with conflicting mfr/model |
| `likely_duplicate` | duplicate tag, same data |
| `needs_user_review` | other conflicts |
| `low_confidence_extraction` | low confidence score |

## Current limitations

- No OCR/vision yet (`ocrPending` flag on PDF units)
- RCP tag counting is stubbed (tags from page text only)
- XLSX parser not wired (see `excel-extractor.ts`)
- LLM hooks reserved for: ambiguous classification, messy column mapping, review summaries

## Future work

- OCR + vision crops for symbols/sketches
- Drawing tag counting on RCP pages
- SheetJS/ExcelJS adapter for `.xlsx`
- LLM column mapper behind explicit interface

## Downstream contract

Spec Searcher consumes `FixtureHandoffPackage.fixtures` — especially:

- `manufacturerRaw` / `manufacturerNormalized`
- `modelNumberRaw` / `modelNumberCleanGuess`
- `searchHints`
- `evidence`
- `manufacturerDomainHints` (package level)
