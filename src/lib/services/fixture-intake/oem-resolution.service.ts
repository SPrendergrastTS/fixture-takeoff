import type { FixtureSeed } from "@/lib/fixture-intake/types";
import { isSpecFindReadyForModelConfigure } from "@/lib/fixture-intake/model-configure-gates";
import {
  pdfExtractedValuesForOrderCode,
  type PdfExtractedOrderCodeValues,
} from "@/lib/fixture-intake/order-code-extracted-values";
import { productFamilyFallbacksForSeed } from "@/lib/fixture-intake/product-family-fallbacks";
import {
  flattenModelConfigureResults,
  runFixtureIntakeModelConfigure,
} from "@/lib/services/fixture-intake/model-configure.service";
import {
  flattenSpecFindResults,
  runFixtureIntakeSpecFind,
} from "@/lib/services/fixture-intake/spec-find.service";
import { syncResolvedFixtureWithConfiguratorMirror } from "@/lib/services/spec-searcher/order-code-builder";
import type { ModelConfigureProgressEvent } from "@/lib/services/spec-searcher/model-config-agent";
import type { SpecFindProgressEvent } from "@/lib/services/spec-searcher/spec-finder-agent";
import type {
  ConfiguratorMirror,
  FetchedSource,
  ResolvedFixture,
  SpecFindBatchResult,
  SpecFindResult,
  SpecSearchBatchResult,
} from "@/lib/services/spec-searcher/types";

export type FixtureIntakeOemResolutionProgressEvent =
  | {
      stage: "spec-find";
      event: SpecFindProgressEvent;
    }
  | {
      stage: "model-configure";
      event: ModelConfigureProgressEvent;
    };

export type FixtureIntakeOemResolutionResult = {
  specFind: SpecFindBatchResult;
  modelConfigure: SpecSearchBatchResult;
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
  configuratorMirrors: ConfiguratorMirror[];
};

export async function runFixtureIntakeOemResolution(
  seeds: FixtureSeed[],
  options?: {
    onProgress?: (event: FixtureIntakeOemResolutionProgressEvent) => void | Promise<void>;
    prepareSpecFindResult?: (result: SpecFindResult) => Promise<SpecFindResult>;
    loadFileBytes?: (fixtureId: string, fileId: string) => Promise<Buffer | null>;
    projectContextLines?: readonly string[];
    deepSearch?: boolean;
  }
): Promise<FixtureIntakeOemResolutionResult> {
  const preparedSpecFindResults = new Map<string, Promise<SpecFindResult>>();
  const prepareOnce = (result: SpecFindResult): Promise<SpecFindResult> => {
    const existing = preparedSpecFindResults.get(result.fixtureId);
    if (existing) return existing;
    const prepared = prepareSpecFindResult(result, options?.prepareSpecFindResult);
    preparedSpecFindResults.set(result.fixtureId, prepared);
    return prepared;
  };

  const specFind = await runFixtureIntakeSpecFind(seeds, {
    loadFileBytes: options?.loadFileBytes,
    projectContextLines: options?.projectContextLines,
    deepSearch: options?.deepSearch,
    onProgress: async (event) => {
      const prepared = event.result ? await prepareOnce(event.result) : undefined;
      await options?.onProgress?.({
        stage: "spec-find",
        event: prepared ? { ...event, result: prepared } : event,
      });
    },
  });

  const specFindResults = await Promise.all(
    flattenSpecFindResults(specFind).map((result) => prepareOnce(result))
  );

  const specFindByFixtureId = new Map(
    specFindResults.map((result) => [result.fixtureId, result])
  );
  const sourceTextByFixtureId = new Map(
    specFindResults.map((result) => [result.fixtureId, sourceTextForMirror(result.fetchedSource)])
  );
  const extractedValuesByFixtureId = new Map(
    seeds.map((seed) => [seed.fixtureId, pdfExtractedValuesForOrderCode(seed)])
  );
  const productFamilyFallbacksByFixtureId = new Map(
    seeds.map((seed) => [seed.fixtureId, productFamilyFallbacksForSeed(seed)])
  );
  const modelTargets = seeds.flatMap((seed) => {
    const specResult = specFindByFixtureId.get(seed.fixtureId);
    if (!specResult || !shouldRunModelConfigure(specResult)) return [];
    return [{ seed, specFind: specResult }];
  });

  const modelConfigure =
    modelTargets.length > 0
      ? await runFixtureIntakeModelConfigure(modelTargets, {
          onProgress: async (event) => {
            const resolved = event.resolved
              ? withConfiguratorMirror(
                  event.resolved,
                  sourceTextByFixtureId.get(event.fixtureId),
                  extractedValuesByFixtureId.get(event.fixtureId),
                  productFamilyFallbacksByFixtureId.get(event.fixtureId)
                )
              : undefined;
            await options?.onProgress?.({
              stage: "model-configure",
              event: resolved ? { ...event, resolved } : event,
            });
          },
        })
      : emptyModelConfigureBatch();

  const modelConfigureResults = flattenModelConfigureResults(modelConfigure).map(
    (result) =>
      withConfiguratorMirror(
        result,
        sourceTextByFixtureId.get(result.fixtureId),
        extractedValuesByFixtureId.get(result.fixtureId),
        productFamilyFallbacksByFixtureId.get(result.fixtureId)
      )
  );
  const configuratorMirrors = modelConfigureResults
    .map((result) => result.configuratorMirror)
    .filter((mirror): mirror is ConfiguratorMirror => mirror != null);

  return {
    specFind,
    modelConfigure,
    specFindResults,
    modelConfigureResults,
    configuratorMirrors,
  };
}

async function prepareSpecFindResult(
  result: SpecFindResult,
  prepare?: (result: SpecFindResult) => Promise<SpecFindResult>
): Promise<SpecFindResult> {
  return prepare ? prepare(result) : result;
}

function withConfiguratorMirror(
  result: ResolvedFixture,
  sourceText: string | null | undefined,
  extractedValues: PdfExtractedOrderCodeValues | undefined,
  productFamilyFallbacks: Array<string | null | undefined> | undefined
): ResolvedFixture {
  return syncResolvedFixtureWithConfiguratorMirror(result, {
    extractedValues,
    productFamilyFallbacks,
    sourceText,
  });
}

function shouldRunModelConfigure(specFind: SpecFindResult): boolean {
  if (isSpecFindReadyForModelConfigure(specFind)) return true;
  if (specFind.status === "not_found") return false;
  if (!specFind.officialSource) return false;
  return Boolean(
    specFind.savedSpecSheetUrl?.trim() ||
      specFind.savedSpecSheetOriginalUrl?.trim() ||
      specFind.specSheetUrl?.trim() ||
      (specFind.fetchedSource?.fetchStatus === "ok" &&
        specFind.fetchedSource.mimeType === "application/pdf")
  );
}

function sourceTextForMirror(source: FetchedSource | null | undefined): string | null {
  if (source?.fetchStatus !== "ok" || source.mimeType !== "application/pdf") return null;
  return source.pdfText ?? source.text ?? null;
}

function emptyModelConfigureBatch(): SpecSearchBatchResult {
  return {
    resolved: [],
    resolvedPartial: [],
    needsReview: [],
    notFound: [],
    summary: {
      total: 0,
      resolved: 0,
      resolvedPartial: 0,
      needsReview: 0,
      notFound: 0,
      averageConfidence: 0,
    },
  };
}
