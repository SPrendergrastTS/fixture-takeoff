# Spec Searcher Agents

Backend modules that take fixture seed packages from Document Intake and resolve official manufacturer spec sheets, product pages, and evidence-locked catalog/order codes.

## Three-agent split (workbench)

| Agent | Module | Output |
|-------|--------|--------|
| **Spec find** | `spec-finder-agent.ts` → `runSpecFinder` | `SpecFindResult` (URLs, fetched PDF, guide preview) |
| **Model configure** | `model-config-agent.ts` → `runModelConfigurer` | `ResolvedFixture` (final order code, segment evidence) |
| **Composite** | `searcher-agent.ts` → `runSpecSearcher` | Spec find → model configure (drawing lean pipeline) |

## Purpose

For each fixture seed:

1. Resolve official manufacturer domain
2. Plan and run web searches (provider abstraction)
3. Fetch/rank official PDFs and product pages
4. Parse ordering guides (model configure only)
5. Validate model segments against source evidence (model configure only)
6. Score confidence and emit results

## Location

`src/lib/services/spec-searcher/`

## Entry points

```typescript
import { runSpecFinder } from "@/lib/services/spec-searcher/spec-finder-agent";
import { runModelConfigurer } from "@/lib/services/spec-searcher/model-config-agent";
import { runSpecSearcher } from "@/lib/services/spec-searcher/searcher-agent";

// Workbench agent 2
const specFind = await runSpecFinder({ fixtures: inputs, runtime: { searchProvider } });

// Workbench agent 3
const configured = await runModelConfigurer({
  items: seeds.map((seed, i) => ({ fixture: map(seed), specFind: specFind.found[i] })),
});

// Drawing review composite
const batch = await runSpecSearcher({ fixtures: inputs, runtime: { searchProvider } });
```

## Evidence-locked model rule

The agent may mutate queries during search, but **final model segments must be source-backed**:

- confirmed token on OEM PDF/page
- allowed ordering-guide option supported by intake evidence
- unknown required segment → placeholder `__SEGMENT_UNKNOWN__`
- never silently “fix” a segment without evidence

## Confidence scoring

Weighted factors (see `confidence-scorer.ts`):

- official manufacturer source
- official PDF spec sheet
- ordering guide parsed
- raw model found in source
- matched intake attributes
- penalties for unresolved segments, distributor-only evidence, no fetch

Labels: `high` (≥0.85), `medium` (≥0.70), `low` (≥0.50), `needs_review` (<0.50)

## Stop conditions

Per fixture (defaults in `DEFAULT_SPEC_SEARCH_OPTIONS`):

- stop early on high-confidence official PDF match
- max 12 search attempts
- max 8 fetched sources
- max 6 official-domain queries
- resolve when confidence ≥ 0.85 and no unresolved placeholders

## Web search provider

Implement `WebSearchProvider` or use the built-in tiered flow:

1. **Deterministic OEM search** (sitemap, site search, catalog-compact PDF guesses) — always runs first via `createDeterministicWebSearchProvider`.
2. **OpenAI `web_search_preview` fallback** — runs when deterministic search returns no URLs or all fetches fail (`useOpenAiWebSearchFallback: true`, requires `OPENAI_API_KEY`).
3. **LLM browse spec rescue** — when a product page is known but no PDF was fetched, `resolveSpecSheetViaLlmBrowse` runs targeted `site:` searches and verifies citation URLs.

Stub included for tests. Optional external providers: Tavily, SerpAPI, Bing, Google PSE, Firecrawl.

## Caching

`InMemorySpecSearcherCache` interface for:

- manufacturer domain
- spec sheet URL
- (future) parsed ordering guide, resolved model

## Reused repo capabilities

- `fixtureManufacturerWeb.service` — fetch, domain checks, spec URL heuristics
- `fixtureManufacturerModelConfiguration.service` — ordering guide column parse
- `fixtureManufacturerOrderCodeGuide.service` — token/column matching

## Current limitations

- Default runtime uses stub web search (tests pass canned results)
- Playwright fallback for JS-heavy pages: TODO in `page-fetcher.ts`
- LLM extraction for messy guides: hook reserved in `spec-extractor.ts`
- Spectral/LM-79 PDFs penalized/rejected via existing spec URL heuristics

## Input contract (from Document Intake)

Minimum useful fields:

- `fixtureId`, `tag`
- `manufacturerRaw` / `manufacturerNormalized`
- `modelNumberRaw`
- `searchHints`, `manufacturerDomainHints`, `intakeEvidence`

## Output contract

`SpecSearchBatchResult` groups fixtures into:

- `resolved`
- `resolvedPartial`
- `needsReview`
- `notFound`

Each `ResolvedFixture` includes URLs, final model, placeholders, evidence, attempts, and `nextActions`.
