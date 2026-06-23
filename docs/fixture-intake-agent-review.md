# Fixture Intake Agent Review

Last reviewed: 2026-05-31

## Scope

This review covers the Takeoff fixture intake, spec-sheet lookup, model-number configuration, and bid comparison flows. It focuses on the agent boundary between:

- Document intake: `src/lib/services/fixture-intake/intake-agent.ts`
- Spec-sheet lookup: `src/lib/services/fixture-intake/spec-find.service.ts`
- Model-number validation/configuration: `src/lib/services/fixture-intake/model-configure.service.ts`
- Unified resolver: `src/lib/services/fixture-intake/oem-resolution.service.ts`
- Buyable model configurator: `src/lib/services/spec-searcher/order-code-builder.ts`
- Bid upload and comparison: `src/lib/services/fixture-intake-local/bid-api.service.ts` and `src/lib/services/fixture-intake/bid-comparison.service.ts`

## Current State

The workbench now has a unified project-fixture OEM flow:

1. `runFixtureIntakeOemResolution` runs spec find.
2. It gates only ready spec-find results into model configure.
3. It attaches a `configuratorMirror` to every configured fixture.
4. The UI uses the combined `Resolve spec + model` flow as the primary action.

Separate spec-find and model-configure endpoints still exist for troubleshooting and backward compatibility. They should be treated as lower-level tools, not the primary user workflow.

The buyable model-number configurator now mirrors parsed spec-sheet structure instead of showing every extracted schedule attribute. For WE-EF, the visible model-number fields are restricted to buyable order-code components such as light distribution, catalog number, lumens, and finish. Driver, dimming, and color temperature are excluded when they are not part of the buyable order code.

Bid upload now supports multiple PDF/CSV/TSV files from the UI. Each bid is extracted, linked to project fixture tags, run through the same OEM resolver for searchable fixtures, and rendered in a comparison table with project OEM, bid OEM, commercial terms, readiness, and promote/eliminate decisions. Batch uploads preserve successful files when another file fails and report the per-file failure back to the user.

## Completed Improvements

- Unified the spec find plus model configure flow through `runFixtureIntakeOemResolution`.
- Added durable configurator mirrors so persisted or legacy model-configure results can be backfilled.
- Constrained configurator selections to spec-sheet option values before assembling or persisting model numbers.
- Kept ambiguous values, such as a PDF extract of `Black` against spec options `RAL9004` and `RAL9016`, as user-action gaps instead of silently selecting an option.
- Added WE-EF evidence grouping and carousel behavior so fields can point to configurations, finish/colors, and other spec-sheet areas separately.
- Built persisted configurator mirrors with spec-sheet source text when available so bid comparison and stored agent results match the UI configurator fields.
- Scoped configuration highlights to the selected Part ID and related row values instead of highlighting unrelated part IDs.
- Added spec-sheet preview highlight regression coverage so table titles such as `Part ID` and `Rated lumens` are ignored even if they are accidentally submitted as highlight terms.
- Added a configurator selection persistence path so user-completed gaps update the stored mirror, cleared selections become gaps again, and completed values can flow into bid comparison readiness instead of living only in the current UI state.
- Added bid comparison readiness states: link needed, OEM pending, gap resolution needed, mismatch review, and ready to decide.
- Improved bid tag auto-linking for common bid labels such as `Fixture Type L-1`.
- Sorted bid comparison rows by review priority so decision blockers appear before ready rows.
- Added partial-success reporting for local batch bid uploads.

## Key Risks

1. OEM-specific parsing is concentrated in shared helpers.
   WE-EF-specific behavior lives in `ordering-guide-parser.ts` and `order-code-builder.ts`. That helped move quickly, but it will become brittle as Light Projects, LED Linear, Zero Lighting, WE-EF, and others need different configurator rules.

2. Evidence verification is mostly unit-level.
   Tests confirm highlight terms and preview grouping, but there is not yet an automated browser or image-level regression that proves the rendered crop highlights only the correct cells.

3. The workbench component is too large.
   `fixture-intake-workbench.tsx` owns upload state, extraction runs, spec/model run state, bid comparison, configurator state, and detail panes. Lint already reports React hook warnings in this file. This increases regression risk for future UI changes.

4. Batch bid upload still has limited progress reporting.
   The local route now preserves successful files and returns per-file failure status, but uploads still do not stream live per-file progress while extraction and OEM resolution are running.

5. Agent traces are not first-class decision artifacts.
   Search attempts and evidence are captured, but the system does not yet expose a consolidated "why this model number is buyable" trace per fixture and bid row.

## Recommendations

1. Introduce OEM configurator adapters.
   Move manufacturer-specific logic behind a small interface:
   `detect`, `parseOptions`, `modelSegments`, `evidenceGroups`, and `assemble`. Keep WE-EF as the first adapter and add adapters as real fixtures demand them.

2. Make `/oem-resolve/run` the canonical app path.
   Keep `/spec-find/run` and `/model-configure/run` for debug tools, but update READMEs and UI copy so contributors do not build new features on the old split flow.

3. Add visual evidence regression tests.
   For known fixtures, assert that preview requests include only expected terms, then use a lightweight rendered preview check for nonblank crop and scoped highlights.

4. Add live per-bid progress reporting.
   The batch route accepts `files[]` and preserves partial success; the next step is to stream per-file extraction/OEM progress so long-running bid batches feel observable.

5. Extract bid comparison UI into smaller components.
   Split `BidComparisonPanel`, row rendering, and decision controls into a dedicated module. This will make the bid workflow easier to evolve and will reduce noise from the large workbench file.

6. Add fixture-family evals before broadening automation.
   Keep the WE-EF tests as the template, then add focused eval fixtures for Light Projects, Zero Lighting, LED Linear, Linea Light, Light Graphix, Stoane, Santa & Cole, and Lumenpulse.

7. Persist a configurator decision log.
   Store the selected/gap values, source evidence group, user edits, and final promoted/eliminated bid decision together. This will matter when the estimator needs to justify why a bid was accepted or rejected.

## Requirement Trace

| Requirement | Current implementation evidence | Status |
|---|---|---|
| Review repo/agents and recommend improvements | This document | Documented |
| Combine get spec sheet and validate model number agents | `runFixtureIntakeOemResolution` and `/api/fixture-intake/oem-resolve/run` | Implemented |
| Output mirrors spec-sheet model-number configurator | `order-code-builder.ts`, `OemOrderCodeBuilder`, `configuratorMirror` | Implemented for WE-EF and generic guide segments |
| Clearly label gaps for user completion | Configurator gap status, red attention style, unresolved placeholders, persisted user selections | Implemented |
| Use spec-sheet evidence for every field | `oemEvidencePreviews` evidence groups and highlight terms | Implemented at term/group level; visual regression still recommended |
| Upload bids | `BidComparisonPanel`, multiple-file UI, `files[]` batch payload on `/documents/[documentId]/bids`, partial-success batch responses | Implemented |
| Extract bid fixtures | `uploadLocalBidDocument` calls `extractLocalIntakeDocument` | Implemented |
| Link bid fixtures to project spec fixture tags | `buildBidDocumentComparison` normalized/manual link logic | Implemented |
| Run bid fixtures through same spec/model flow | `resolveLocalBidOemEvidence` calls `runFixtureIntakeOemResolution` | Implemented |
| Easy comparison UI for promote/eliminate decisions | Bid comparison table with readiness, project/bid OEM, commercial terms, decision actions | Implemented, with UI decomposition recommended |
