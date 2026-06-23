# Spec Searcher Agents

Backend modules that take fixture seed packages from Document Intake and resolve official manufacturer spec sheets, product pages, and evidence-locked catalog/order codes.

## Agent Flow

| Layer | Module | Output |
|-------|--------|--------|
| **Spec find** | `spec-finder-agent.ts` -> `runSpecFinder` | `SpecFindResult` with URLs, fetched PDF, and guide preview |
| **Model configure** | `model-config-agent.ts` -> `runModelConfigurer` | `ResolvedFixture` with final order code and segment evidence |
| **Unified OEM resolver** | `fixture-intake/oem-resolution.service.ts` -> `runFixtureIntakeOemResolution` | Spec-find results, model-configure results, and `configuratorMirror` data |
| **Legacy composite** | `searcher-agent.ts` -> `runSpecSearcher` | Spec find -> model configure for older drawing review paths |

The workbench should prefer the unified OEM resolver. The split agents remain useful for debugging, tests, and targeted re-runs.

## Purpose

For each fixture seed:

1. Resolve official manufacturer domain
2. Plan and run web searches through a provider abstraction
3. Fetch/rank official PDFs and product pages
4. Parse ordering guides
5. Validate model segments against source evidence
6. Build a buyable model-number configurator with gaps for user action
7. Score confidence and emit results

## Location

`src/lib/services/spec-searcher/`

## Entry Points

```typescript
import { runSpecFinder } from "@/lib/services/spec-searcher/spec-finder-agent";
import { runModelConfigurer } from "@/lib/services/spec-searcher/model-config-agent";
import { runFixtureIntakeOemResolution } from "@/lib/services/fixture-intake/oem-resolution.service";

// Preferred workbench flow
const resolved = await runFixtureIntakeOemResolution(fixtures);

// Lower-level debug tools
const specFind = await runSpecFinder({ fixtures: inputs, runtime: { searchProvider } });
const configured = await runModelConfigurer({
  items: seeds.map((seed, i) => ({ fixture: map(seed), specFind: specFind.found[i] })),
});
```

## Evidence-Locked Model Rule

The agent may mutate queries during search, but **final model segments must be source-backed**:

- confirmed token on OEM PDF/page
- allowed ordering-guide option supported by intake evidence
- unknown required segment -> placeholder `__SEGMENT_UNKNOWN__`
- never silently "fix" a segment without evidence
- never assemble a selected value that is outside the parsed spec-sheet option set

## Configurator Rule

The user-facing output should mirror the OEM spec-sheet model-number configurator, not every extracted schedule attribute. Only fields that participate in the buyable order code should appear. Non-model attributes such as dimming or driver are evidence only unless the OEM guide makes them part of the order code.

For unresolved fields:

- show a visible gap
- show options parsed from the spec sheet when available
- use dropdowns only for spec-sheet options
- keep ambiguous PDF extracts as evidence, not selections
- provide evidence previews for the table or page that backs the field

## Confidence Scoring

Weighted factors (see `confidence-scorer.ts`):

- official manufacturer source
- official PDF spec sheet
- official PDF URL matched to schedule identity when the OEM blocks download
- ordering guide parsed
- raw model found in source
- matched intake attributes
- penalties for unresolved segments, distributor-only evidence, no fetch

Labels: `high` (>=0.85), `medium` (>=0.70), `low` (>=0.50), `needs_review` (<0.50).

## Stop Conditions

Per fixture (defaults in `DEFAULT_SPEC_SEARCH_OPTIONS`):

- stop early on high-confidence official PDF match
- max 12 search attempts
- max 8 fetched sources
- max 6 official-domain queries
- resolve when confidence >= 0.85 and no unresolved placeholders

## Web Search Provider

Implement `WebSearchProvider` or use the built-in tiered flow:

1. Deterministic OEM search: sitemap, site search, catalog-compact PDF guesses
2. OpenAI `web_search_preview` fallback when deterministic search returns no URLs or all fetches fail
3. LLM browse spec rescue when a product page is known but no PDF was fetched

Stub included for tests. Optional external providers: Tavily, SerpAPI, Bing, Google PSE, Firecrawl.

## Current Limitations

- Default runtime uses stub web search in tests
- Playwright fallback for JS-heavy pages is still a TODO in `page-fetcher.ts`
- LLM extraction for messy guides has a reserved hook in `spec-extractor.ts`
- OEM-specific configurator rules are still concentrated in shared helpers; move them into adapters as coverage grows
- Spectral/LM-79 PDFs are penalized/rejected via existing spec URL heuristics

## Input Contract

Minimum useful fields from Document Intake:

- `fixtureId`, `tag`
- `manufacturerRaw` / `manufacturerNormalized`
- `modelNumberRaw`
- `searchHints`, `manufacturerDomainHints`, `intakeEvidence`

## Output Contract

`SpecSearchBatchResult` groups fixtures into:

- `resolved`
- `resolvedPartial`
- `needsReview`
- `notFound`

Each `ResolvedFixture` includes URLs, final model, placeholders, evidence, attempts, and `nextActions`. The unified resolver also attaches `configuratorMirror` using the spec-sheet text when available, so the UI, persisted agent results, and bid comparison use the same buyable model-number representation. User selections in the configurator patch the stored mirror through the fixture configurator endpoint, which lets completed gaps participate in downstream bid readiness and model comparison.
