import type {
  BidComparisonResponse,
  BidFixtureDecision,
  BidValidationResponse,
  BidUploadBatchItem,
} from "@/lib/fixture-intake/bids";
import {
  isEmailBidUploadFile,
  isSupportedBidDocumentFile,
  unsupportedBidDocumentMessage,
} from "@/lib/fixture-intake/bid-upload";
import { extractBidEmailPackageFiles } from "@/lib/fixture-intake/bid-email-server";
import type { ExtractionResult, FixtureSeed } from "@/lib/fixture-intake/types";
import { isFixtureSearchable } from "@/lib/fixture-intake/searchable";
import {
  buildBidDocumentComparison,
  consolidateBidPackageRevisionComparisons,
  inferBidVendorName,
} from "@/lib/services/fixture-intake/bid-comparison.service";
import { runFixtureIntakeOemResolution } from "@/lib/services/fixture-intake/oem-resolution.service";
import {
  extractLocalIntakeDocument,
  deleteLocalIntakeDocument,
  getLocalFixtureFileBytes,
  getLocalIntakeDocumentResult,
  listLocalAgentResultsForDocument,
  LocalIntakeError,
  saveLocalSpecSheetForSpecFindResult,
  setLocalModelConfigureResults,
  setLocalSpecFindResults,
  updateLocalIntakeFixtureCanonicalFields,
  uploadLocalIntakeDocument,
  uploadLocalIntakeProject,
} from "@/lib/services/fixture-intake-local/intake-api.service";
import {
  listPersistedBidLinks,
  setPersistedBidFixtureDecision,
  setPersistedBidFixtureLink,
  setPersistedBidVendorName,
  upsertPersistedBidLink,
} from "@/lib/services/fixture-intake-local/bid-persistence.service";
import {
  buildLocalProjectContextLines,
  listLocalProjectContextFiles,
  uploadLocalProjectContextFiles,
} from "@/lib/services/fixture-intake-local/project-context.service";
import type {
  ResolvedFixture,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";
import type { CanonicalScheduleField } from "@/schemas/fixtureScheduleColumns";

export const BID_OEM_RESOLUTION_DEEP_SEARCH = true;

export async function uploadLocalBidDocument(
  specDocumentId: string,
  file: File,
  options?: {
    resolveOem?: boolean;
  }
): Promise<{
  bidDocument: ExtractionResult;
  comparison: BidComparisonResponse;
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
}> {
  const spec = await getLocalIntakeDocumentResult(specDocumentId);
  const upload = await uploadLocalBidDocumentCore(
    specDocumentId,
    file,
    spec.document.projectName ?? spec.document.filename,
    options
  );

  return {
    ...upload,
    comparison: await getLocalBidComparison(specDocumentId),
  };
}

export async function uploadLocalBidDocuments(
  specDocumentId: string,
  files: File[],
  options?: {
    resolveOem?: boolean;
  }
): Promise<{
  bidDocuments: ExtractionResult[];
  uploads: BidUploadBatchItem[];
  failedUploads: number;
  comparison: BidComparisonResponse;
}> {
  const spec = await getLocalIntakeDocumentResult(specDocumentId);
  const projectName = spec.document.projectName ?? spec.document.filename;

  const upload = await uploadLocalBidPackageCore(specDocumentId, files, projectName, options);
  const uploads: BidUploadBatchItem[] = [
    {
      filename: bidPackageUploadLabel(files),
      status: "uploaded",
      bidDocument: upload.bidDocument,
      specFindResults: upload.specFindResults,
      modelConfigureResults: upload.modelConfigureResults,
    },
  ];

  return {
    bidDocuments: [upload.bidDocument],
    uploads,
    failedUploads: 0,
    comparison: await getLocalBidComparison(specDocumentId),
  };
}

async function uploadLocalBidDocumentCore(
  specDocumentId: string,
  file: File,
  projectName: string,
  options?: {
    resolveOem?: boolean;
  }
): Promise<{
  bidDocument: ExtractionResult;
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
}> {
  if (!isSupportedBidDocumentFile(file)) {
    throw new LocalIntakeError(unsupportedBidDocumentMessage(file), 415);
  }

  const uploaded = isEmailBidUploadFile(file)
    ? await uploadLocalBidEmailPackage(file, { projectName })
    : await uploadLocalIntakeDocument(file, { projectName });
  if (!isEmailBidUploadFile(file)) {
    await uploadLocalProjectContextFiles(uploaded.id, [file], { analyze: false });
  }
  const uploadedAt = new Date().toISOString();
  await upsertPersistedBidLink({
    specDocumentId,
    bidDocumentId: uploaded.id,
    uploadedAt,
    vendorName: inferBidVendorName(uploaded, []),
    fixtureDecisions: {},
  });

  const bidDocument = await extractLocalIntakeDocument(uploaded.id);

  await upsertPersistedBidLink({
    specDocumentId,
    bidDocumentId: uploaded.id,
    uploadedAt,
    vendorName: inferBidVendorName(bidDocument.document, bidDocument.fixtures),
    fixtureDecisions: {},
  });

  const oemResults =
    options?.resolveOem === false
      ? { specFindResults: [], modelConfigureResults: [] }
      : await resolveLocalBidOemEvidence(uploaded.id, bidDocument, { specDocumentId });

  return {
    bidDocument,
    ...oemResults,
  };
}

async function uploadLocalBidPackageCore(
  specDocumentId: string,
  files: File[],
  projectName: string,
  options?: {
    resolveOem?: boolean;
  }
): Promise<{
  bidDocument: ExtractionResult;
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
}> {
  const packageFiles = await expandLocalBidPackageFiles(files);
  if (packageFiles.length === 0) {
    throw new LocalIntakeError("Bid package did not contain supported files.", 422);
  }
  if (packageFiles.length === 1) {
    return uploadLocalBidDocumentCore(specDocumentId, packageFiles[0]!, projectName, options);
  }

  const uploaded = await uploadLocalIntakeProject(packageFiles, { projectName });
  const uploadedAt = new Date().toISOString();
  await upsertPersistedBidLink({
    specDocumentId,
    bidDocumentId: uploaded.id,
    uploadedAt,
    vendorName: inferBidVendorName(uploaded, []),
    fixtureDecisions: {},
  });

  const bidDocument = await extractLocalIntakeDocument(uploaded.id);
  await upsertPersistedBidLink({
    specDocumentId,
    bidDocumentId: uploaded.id,
    uploadedAt,
    vendorName: inferBidVendorName(bidDocument.document, bidDocument.fixtures),
    fixtureDecisions: {},
  });

  const oemResults =
    options?.resolveOem === false
      ? { specFindResults: [], modelConfigureResults: [] }
      : await resolveLocalBidOemEvidence(uploaded.id, bidDocument, { specDocumentId });

  return {
    bidDocument,
    ...oemResults,
  };
}

async function expandLocalBidPackageFiles(files: File[]): Promise<File[]> {
  const expanded: File[] = [];
  for (const file of files) {
    if (!isSupportedBidDocumentFile(file)) {
      throw new LocalIntakeError(unsupportedBidDocumentMessage(file), 415);
    }
    if (!isEmailBidUploadFile(file)) {
      expanded.push(file);
      continue;
    }
    expanded.push(...(await extractBidEmailPackageFiles(file)));
  }
  return expanded;
}

function bidPackageUploadLabel(files: File[]): string {
  if (files.length === 1) return files[0]?.name ?? "Bid package";
  const commonFolder = commonBidPackageFolder(files);
  return commonFolder ? `${commonFolder} bid package` : `${files.length} bid files`;
}

function commonBidPackageFolder(files: File[]): string | null {
  const folders = files
    .map((file) => file.name.split(/[\\/]+/).filter(Boolean).slice(0, -1)[0]?.trim())
    .filter((folder): folder is string => Boolean(folder));
  const [first] = folders;
  if (!first || folders.length !== files.length) return null;
  return folders.every((folder) => folder.toLowerCase() === first.toLowerCase()) ? first : null;
}

async function uploadLocalBidEmailPackage(
  file: File,
  options: { projectName: string }
) {
  const packageFiles = await extractBidEmailPackageFiles(file);
  if (packageFiles.length === 0) {
    throw new LocalIntakeError(
      "Email bid did not contain readable body text or supported bid attachments.",
      422
    );
  }
  return uploadLocalIntakeProject(packageFiles, options);
}

function bidUploadErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return "Bid upload failed.";
}

async function bidResolutionTargets(
  specDocumentId: string,
  bidDocumentId: string,
  bidFixtures: FixtureSeed[]
): Promise<FixtureSeed[]> {
  const comparison = await getLocalBidComparison(specDocumentId).catch(() => null);
  const comparisonByBidFixtureId = new Map<
    string,
    BidComparisonResponse["bids"][number]["fixtures"][number]
  >();
  for (const bid of comparison?.bids ?? []) {
    for (const fixture of bid.fixtures) {
      if (fixture.bidDocumentId === bidDocumentId) {
        comparisonByBidFixtureId.set(fixture.bidFixtureId, fixture);
      }
    }
  }

  return bidFixtures
    .map((fixture) =>
      bidFixtureWithLinkedSpecFallback(
        fixture,
        comparisonByBidFixtureId.get(fixture.fixtureId)?.specFixture ?? null
      )
    )
    .filter((fixture) => isFixtureSearchable(fixture));
}

function bidFixtureWithLinkedSpecFallback(
  bidFixture: FixtureSeed,
  specFixture: FixtureSeed | null
): FixtureSeed {
  if (!specFixture) return bidFixture;

  const description = usefulBidDescription(bidFixture) ?? specFixture.description;
  const status =
    bidFixture.status === "missing_required_data" || bidFixture.status === "conflicting_data"
      ? specFixture.status
      : bidFixture.status;
  return {
    ...bidFixture,
    tag: bidFixture.tag?.trim() || specFixture.tag,
    manufacturerRaw: bidFixture.manufacturerRaw?.trim() || specFixture.manufacturerRaw,
    manufacturerNormalized:
      bidFixture.manufacturerNormalized?.trim() || specFixture.manufacturerNormalized,
    modelNumberRaw: bidFixture.modelNumberRaw?.trim() || specFixture.modelNumberRaw,
    modelNumberCleanGuess:
      bidFixture.modelNumberCleanGuess?.trim() || specFixture.modelNumberCleanGuess,
    description,
    technicalAttributes: {
      ...(specFixture.technicalAttributes ?? {}),
      ...(bidFixture.technicalAttributes ?? {}),
    },
    status,
    searchHints: uniqueStrings([
      ...buildBidOemSearchHints(bidFixture, specFixture, description),
      ...(specFixture.searchHints ?? []),
      ...(bidFixture.searchHints ?? []),
      specFixture.tag?.trim()
        ? `Use linked basis-of-design fixture ${specFixture.tag.trim()} for bid OEM validation.`
        : null,
    ]),
  };
}

export function buildBidOemSearchHints(
  bidFixture: FixtureSeed,
  specFixture: FixtureSeed | null,
  description: string | null | undefined
): string[] {
  const manufacturer =
    bidFixture.manufacturerNormalized?.trim() ||
    bidFixture.manufacturerRaw?.trim() ||
    specFixture?.manufacturerNormalized?.trim() ||
    specFixture?.manufacturerRaw?.trim() ||
    "";
  const model =
    bidFixture.modelNumberRaw?.trim() ||
    bidFixture.modelNumberCleanGuess?.trim() ||
    specFixture?.modelNumberRaw?.trim() ||
    specFixture?.modelNumberCleanGuess?.trim() ||
    "";
  const product = fixtureProductEvidenceValue(bidFixture) || description?.trim() || "";
  const hints = [
    manufacturer && model ? `${manufacturer} ${model} spec sheet pdf` : null,
    manufacturer && model ? `${manufacturer} ${model} datasheet pdf` : null,
    manufacturer && product ? `${manufacturer} ${product} spec sheet pdf` : null,
    manufacturer && product && model ? `${manufacturer} ${product} ${model} pdf` : null,
    product && model ? `${product} ${model} spec sheet` : null,
  ];
  return uniqueStrings(hints).slice(0, 8);
}

function fixtureProductEvidenceValue(fixture: FixtureSeed): string | null {
  for (const item of fixture.sourceEvidence ?? []) {
    const field = item.fieldName.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (field !== "product" && field !== "productname" && !field.includes("productname")) {
      continue;
    }
    const value = item.value?.trim() || item.rawText?.trim();
    if (value) return value;
  }
  return null;
}

function usefulBidDescription(fixture: FixtureSeed): string | null {
  const description = fixture.description?.trim();
  if (!description) return null;
  const normalizedDescription = normalizeLooseText(description);
  const normalizedTag = normalizeLooseText(fixture.tag);
  if (normalizedTag && normalizedDescription === normalizedTag) return null;
  if (/^[a-z0-9]+-?$/i.test(description) && normalizedDescription.startsWith(normalizedTag)) {
    return null;
  }
  return description.length >= 12 ? description : null;
}

function normalizeLooseText(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [
    ...new Set(
      values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))
    ),
  ];
}

async function resolveLocalBidOemEvidence(
  bidDocumentId: string,
  bidDocument: ExtractionResult,
  options?: {
    fixtures?: FixtureSeed[];
    specDocumentId?: string;
  }
): Promise<{
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
}> {
  const targetFixtures = (options?.fixtures ?? bidDocument.fixtures).filter((fixture) =>
    isFixtureSearchable(fixture)
  );
  if (targetFixtures.length === 0) {
    return { specFindResults: [], modelConfigureResults: [] };
  }

  const bidContextLines = await buildLocalProjectContextLines(bidDocumentId).catch(() => []);
  const specContextLines = options?.specDocumentId
    ? await buildLocalProjectContextLines(options.specDocumentId).catch(() => [])
    : [];
  const projectContextLines = uniqueStrings([
    "Bid OEM validation: treat extracted bid manufacturer, model, product, quantity, unit price, and total fields as the primary bid evidence; use linked BOD fixture data only as comparison context.",
    ...bidContextLines,
    ...specContextLines,
  ]).slice(0, 240);
  const resolution = await runFixtureIntakeOemResolution(targetFixtures, {
    projectContextLines,
    deepSearch: BID_OEM_RESOLUTION_DEEP_SEARCH,
    loadFileBytes: async (fixtureId, fileId) => {
      try {
        return (await getLocalFixtureFileBytes(fixtureId, fileId)).bytes;
      } catch {
        return null;
      }
    },
    prepareSpecFindResult: saveSpecSheetIfPossible,
    onProgress: async (progress) => {
      if (progress.stage === "spec-find" && progress.event.result) {
        await setLocalSpecFindResults([progress.event.result]);
      }
    },
  });

  await setLocalSpecFindResults(resolution.specFindResults);
  await setLocalModelConfigureResults(resolution.modelConfigureResults);

  return {
    specFindResults: resolution.specFindResults,
    modelConfigureResults: resolution.modelConfigureResults,
  };
}

async function saveSpecSheetIfPossible(result: SpecFindResult): Promise<SpecFindResult> {
  try {
    return await saveLocalSpecSheetForSpecFindResult(result);
  } catch {
    return result;
  }
}

export async function getLocalBidComparison(
  specDocumentId: string
): Promise<BidComparisonResponse> {
  const spec = await getLocalIntakeDocumentResult(specDocumentId);
  const specAgentResults = await listLocalAgentResultsForDocument(specDocumentId);
  const links = await listPersistedBidLinks(specDocumentId);

  const bids = [];
  for (const link of links) {
    let bid: ExtractionResult;
    try {
      bid = await getLocalIntakeDocumentResult(link.bidDocumentId);
    } catch (error) {
      if (error instanceof LocalIntakeError && error.status === 404) continue;
      throw error;
    }
    const bidAgentResults = await listLocalAgentResultsForDocument(link.bidDocumentId);
    const contextFiles = await listLocalProjectContextFiles(link.bidDocumentId)
      .then((response) => response.files)
      .catch(() => []);
    bids.push({
      ...buildBidDocumentComparison({
        bid,
        link,
        specFixtures: spec.fixtures,
        specOemResults: specAgentResults.modelConfigureResults,
        bidSpecFindResults: bidAgentResults.specFindResults,
        bidOemResults: bidAgentResults.modelConfigureResults,
      }),
      contextFiles,
    });
  }

  return {
    specDocument: spec.document,
    specFixtures: spec.fixtures,
    bids: mergeBidDocumentComparisonGroups(bids),
  };
}

function mergeBidDocumentComparisonGroups(
  bids: BidComparisonResponse["bids"]
): BidComparisonResponse["bids"] {
  const groups = new Map<string, BidComparisonResponse["bids"]>();
  const order: string[] = [];

  for (const bid of bids) {
    const key = bid.vendorName?.trim().toLowerCase() || bid.document.id;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(bid);
  }

  return order.flatMap((key) => {
    const group = groups.get(key) ?? [];
    if (group.length <= 1) return group;
    return [mergeBidDocumentComparisonGroup(group)];
  });
}

function mergeBidDocumentComparisonGroup(
  group: BidComparisonResponse["bids"]
): BidComparisonResponse["bids"][number] {
  const [primary] = group;
  if (!primary) {
    throw new Error("Cannot merge an empty bid group.");
  }

  const fixtures = consolidateBidPackageRevisionComparisons(group.flatMap((bid) => bid.fixtures));
  const contextFilesById = new Map(
    group
      .flatMap((bid) => bid.contextFiles ?? [])
      .map((file) => [file.id, file] as const)
  );
  const sourceDocumentIds = [
    ...new Set(group.flatMap((bid) => bid.sourceDocumentIds ?? [bid.document.id])),
  ];

  return {
    ...primary,
    sourceDocumentIds,
    contextFiles: [...contextFilesById.values()],
    fixtures,
    summary: bidDocumentSummary(fixtures),
  };
}

function bidDocumentSummary(
  fixtures: BidComparisonResponse["bids"][number]["fixtures"]
): BidComparisonResponse["bids"][number]["summary"] {
  return {
    totalFixtures: fixtures.length,
    linkedFixtures: fixtures.filter((fixture) => fixture.linkKind !== "unmatched").length,
    unresolvedOemFixtures: fixtures.filter((fixture) => !fixture.bidOemResult).length,
    pricedFixtures: fixtures.filter(
      (fixture) => fixture.commercial.unitPrice || fixture.commercial.extendedPrice
    ).length,
    decisionReadyFixtures: fixtures.filter((fixture) => fixture.decisionReadiness.ready).length,
    reviewRequiredFixtures: fixtures.filter((fixture) => !fixture.decisionReadiness.ready).length,
    promotedFixtures: fixtures.filter((fixture) => fixture.decision === "promoted").length,
    eliminatedFixtures: fixtures.filter((fixture) => fixture.decision === "eliminated").length,
    featureMismatchFixtures: fixtures.filter((fixture) =>
      fixture.featureRows.some((row) => row.status === "mismatch")
    ).length,
    commercialGapFixtures: fixtures.filter((fixture) =>
      fixture.featureRows.some(
        (row) => row.group === "commercial" && row.status === "missing_bid"
      )
    ).length,
  };
}

function normalizeBidFixtureValidationTargets(
  targets:
    | Array<{ bidDocumentId: string; bidFixtureId: string }>
    | undefined
): Array<{ bidDocumentId: string; bidFixtureId: string }> {
  if (!targets?.length) return [];
  const normalized = new Map<string, { bidDocumentId: string; bidFixtureId: string }>();
  for (const target of targets) {
    const bidDocumentId = target.bidDocumentId.trim();
    const bidFixtureId = target.bidFixtureId.trim();
    if (!bidDocumentId || !bidFixtureId) continue;
    normalized.set(`${bidDocumentId}:${bidFixtureId}`, { bidDocumentId, bidFixtureId });
  }
  return [...normalized.values()];
}

export async function validateLocalBidOemEvidence(
  specDocumentId: string,
  options?: {
    bidDocumentIds?: string[];
    bidFixtures?: Array<{ bidDocumentId: string; bidFixtureId: string }>;
  }
): Promise<BidValidationResponse> {
  const allLinks = await listPersistedBidLinks(specDocumentId);
  const requestedBidFixtures = normalizeBidFixtureValidationTargets(options?.bidFixtures);
  const requestedBidDocumentIds = new Set(
    options?.bidDocumentIds?.map((id) => id.trim()).filter(Boolean)
  );
  const requestedFixtureBidDocumentIds = new Set(
    requestedBidFixtures.map((target) => target.bidDocumentId)
  );
  const requestedLinkDocumentIds =
    requestedFixtureBidDocumentIds.size > 0
      ? requestedFixtureBidDocumentIds
      : requestedBidDocumentIds;
  const requestedFixtureIdsByBidDocumentId = new Map<string, Set<string>>();
  for (const target of requestedBidFixtures) {
    const ids = requestedFixtureIdsByBidDocumentId.get(target.bidDocumentId) ?? new Set<string>();
    ids.add(target.bidFixtureId);
    requestedFixtureIdsByBidDocumentId.set(target.bidDocumentId, ids);
  }
  const links =
    requestedLinkDocumentIds.size > 0
      ? allLinks.filter((link) => requestedLinkDocumentIds.has(link.bidDocumentId))
      : allLinks;
  const specFindResults: SpecFindResult[] = [];
  const modelConfigureResults: ResolvedFixture[] = [];
  const failures: BidValidationResponse["failures"] = [];
  let processedBidDocuments = 0;
  let totalFixtures = 0;
  let processedFixtures = 0;
  let searchableFixtures = 0;

  for (const link of links) {
    try {
      const bidDocument = await getLocalIntakeDocumentResult(link.bidDocumentId);
      const requestedFixtureIds = requestedFixtureIdsByBidDocumentId.get(link.bidDocumentId);
      const candidateFixtures = requestedFixtureIds
        ? bidDocument.fixtures.filter((fixture) => requestedFixtureIds.has(fixture.fixtureId))
        : bidDocument.fixtures;
      const targets = await bidResolutionTargets(
        specDocumentId,
        link.bidDocumentId,
        candidateFixtures
      );
      totalFixtures += requestedFixtureIds?.size ?? bidDocument.fixtures.length;
      processedFixtures += targets.length;
      searchableFixtures += targets.length;
      if (requestedFixtureIds) {
        const fixtureIds = new Set(bidDocument.fixtures.map((fixture) => fixture.fixtureId));
        for (const bidFixtureId of requestedFixtureIds) {
          if (!fixtureIds.has(bidFixtureId)) {
            failures.push({
              bidDocumentId: link.bidDocumentId,
              bidFixtureId,
              filename: link.vendorName ?? null,
              error: "Bid fixture was not found in this bid document.",
            });
          }
        }
      }
      if (targets.length > 0) {
        const resolution = await resolveLocalBidOemEvidence(link.bidDocumentId, bidDocument, {
          fixtures: targets,
          specDocumentId,
        });
        specFindResults.push(...resolution.specFindResults);
        modelConfigureResults.push(...resolution.modelConfigureResults);
      }
      processedBidDocuments += 1;
    } catch (error) {
      failures.push({
        bidDocumentId: link.bidDocumentId,
        filename: link.vendorName ?? null,
        error: bidUploadErrorMessage(error),
      });
    }
  }
  if (requestedBidFixtures.length > 0) {
    for (const target of requestedBidFixtures) {
      if (!links.some((link) => link.bidDocumentId === target.bidDocumentId)) {
        failures.push({
          bidDocumentId: target.bidDocumentId,
          bidFixtureId: target.bidFixtureId,
          filename: null,
          error: "Bid document is not linked to this fixture schedule.",
        });
      }
    }
  }
  for (const bidDocumentId of requestedBidDocumentIds) {
    if (!links.some((link) => link.bidDocumentId === bidDocumentId)) {
      failures.push({
        bidDocumentId,
        filename: null,
        error: "Bid document is not linked to this fixture schedule.",
      });
    }
  }

  return {
    comparison: await getLocalBidComparison(specDocumentId),
    totalBidDocuments:
      requestedLinkDocumentIds.size > 0 ? requestedLinkDocumentIds.size : links.length,
    processedBidDocuments,
    totalFixtures,
    processedFixtures,
    searchableFixtures,
    specFindResults,
    modelConfigureResults,
    failures,
  };
}

export async function validateLocalBidDocumentOemEvidence(
  specDocumentId: string,
  bidDocumentId: string
): Promise<BidValidationResponse> {
  const links = await listPersistedBidLinks(specDocumentId);
  const link = links.find((entry) => entry.bidDocumentId === bidDocumentId);
  if (!link) {
    throw new LocalIntakeError("Bid document is not linked to this fixture schedule.", 404);
  }

  const failures: BidValidationResponse["failures"] = [];
  let processedBidDocuments = 0;
  let totalFixtures = 0;
  let processedFixtures = 0;
  let searchableFixtures = 0;
  let specFindResults: SpecFindResult[] = [];
  let modelConfigureResults: ResolvedFixture[] = [];

  try {
    const bidDocument = await getLocalIntakeDocumentResult(bidDocumentId);
    const targets = await bidResolutionTargets(specDocumentId, bidDocumentId, bidDocument.fixtures);
    totalFixtures = bidDocument.fixtures.length;
    processedFixtures = targets.length;
    searchableFixtures = targets.length;
    if (targets.length > 0) {
      const resolution = await resolveLocalBidOemEvidence(bidDocumentId, bidDocument, {
        fixtures: targets,
        specDocumentId,
      });
      specFindResults = resolution.specFindResults;
      modelConfigureResults = resolution.modelConfigureResults;
    }
    processedBidDocuments = 1;
  } catch (error) {
    failures.push({
      bidDocumentId,
      filename: link.vendorName ?? null,
      error: bidUploadErrorMessage(error),
    });
  }

  return {
    comparison: await getLocalBidComparison(specDocumentId),
    totalBidDocuments: 1,
    processedBidDocuments,
    totalFixtures,
    processedFixtures,
    searchableFixtures,
    specFindResults,
    modelConfigureResults,
    failures,
  };
}

export async function validateLocalBidFixtureOemEvidence(
  specDocumentId: string,
  bidDocumentId: string,
  bidFixtureId: string
): Promise<BidValidationResponse> {
  const links = await listPersistedBidLinks(specDocumentId);
  const link = links.find((entry) => entry.bidDocumentId === bidDocumentId);
  if (!link) {
    throw new LocalIntakeError("Bid document is not linked to this fixture schedule.", 404);
  }

  const failures: BidValidationResponse["failures"] = [];
  let processedBidDocuments = 0;
  let processedFixtures = 0;
  let searchableFixtures = 0;
  let specFindResults: SpecFindResult[] = [];
  let modelConfigureResults: ResolvedFixture[] = [];

  try {
    const bidDocument = await getLocalIntakeDocumentResult(bidDocumentId);
    const fixture = bidDocument.fixtures.find((entry) => entry.fixtureId === bidFixtureId);
    if (!fixture) {
      throw new LocalIntakeError("Bid fixture was not found in this bid document.", 404);
    }

    const [target] = await bidResolutionTargets(specDocumentId, bidDocumentId, [fixture]);
    if (target) {
      searchableFixtures = 1;
      processedFixtures = 1;
      const resolution = await resolveLocalBidOemEvidence(bidDocumentId, bidDocument, {
        fixtures: [target],
        specDocumentId,
      });
      specFindResults = resolution.specFindResults;
      modelConfigureResults = resolution.modelConfigureResults;
    }
    processedBidDocuments = 1;
  } catch (error) {
    failures.push({
      bidDocumentId,
      bidFixtureId,
      filename: link.vendorName ?? null,
      error: bidUploadErrorMessage(error),
    });
  }

  return {
    comparison: await getLocalBidComparison(specDocumentId),
    totalBidDocuments: 1,
    processedBidDocuments,
    totalFixtures: 1,
    processedFixtures,
    searchableFixtures,
    specFindResults,
    modelConfigureResults,
    failures,
  };
}

export async function setLocalBidFixtureDecision(input: {
  specDocumentId: string;
  bidDocumentId: string;
  bidFixtureId: string;
  decision: BidFixtureDecision;
  note?: string | null;
}): Promise<BidComparisonResponse> {
  await setPersistedBidFixtureDecision(input);
  return getLocalBidComparison(input.specDocumentId);
}

export async function updateLocalBidFixtureReview(input: {
  specDocumentId: string;
  bidDocumentId: string;
  bidFixtureId: string;
  decision?: BidFixtureDecision;
  note?: string | null;
  linkedSpecFixtureId?: string | null;
  rank?: number | null;
}): Promise<BidComparisonResponse> {
  if (input.decision) {
    await setPersistedBidFixtureDecision({
      specDocumentId: input.specDocumentId,
      bidDocumentId: input.bidDocumentId,
      bidFixtureId: input.bidFixtureId,
      decision: input.decision,
      note: input.note,
    });
  }
  if ("linkedSpecFixtureId" in input || "rank" in input) {
    await setPersistedBidFixtureLink({
      specDocumentId: input.specDocumentId,
      bidDocumentId: input.bidDocumentId,
      bidFixtureId: input.bidFixtureId,
      ...(Object.prototype.hasOwnProperty.call(input, "linkedSpecFixtureId")
        ? { specFixtureId: input.linkedSpecFixtureId ?? null }
        : {}),
      ...(Object.prototype.hasOwnProperty.call(input, "rank")
        ? { rank: input.rank ?? null }
        : {}),
    });
  }
  return getLocalBidComparison(input.specDocumentId);
}

export async function updateLocalBidFixtureCanonicalFields(input: {
  specDocumentId: string;
  bidDocumentId: string;
  bidFixtureId: string;
  fields: CanonicalScheduleField[];
  page?: number;
}): Promise<BidComparisonResponse> {
  const links = await listPersistedBidLinks(input.specDocumentId);
  const link = links.find((entry) => entry.bidDocumentId === input.bidDocumentId);
  if (!link) {
    throw new LocalIntakeError("Bid document is not linked to this fixture schedule.", 404);
  }

  const bidDocument = await getLocalIntakeDocumentResult(input.bidDocumentId);
  const fixture = bidDocument.fixtures.find((entry) => entry.fixtureId === input.bidFixtureId);
  if (!fixture) {
    throw new LocalIntakeError("Bid fixture was not found in this bid document.", 404);
  }

  await updateLocalIntakeFixtureCanonicalFields(input.bidFixtureId, input.fields, input.page);
  return getLocalBidComparison(input.specDocumentId);
}

export async function renameLocalBidDocument(input: {
  specDocumentId: string;
  bidDocumentId: string;
  vendorName: string;
}): Promise<BidComparisonResponse> {
  try {
    await setPersistedBidVendorName(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Bidder rename failed.";
    throw new LocalIntakeError(message, message === "Bid link not found." ? 404 : 400);
  }
  return getLocalBidComparison(input.specDocumentId);
}

export async function deleteLocalBidDocument(
  specDocumentId: string,
  bidDocumentId: string
): Promise<BidComparisonResponse> {
  const links = await listPersistedBidLinks(specDocumentId);
  if (!links.some((link) => link.bidDocumentId === bidDocumentId)) {
    throw new LocalIntakeError("Bid document is not linked to this fixture schedule.", 404);
  }
  await deleteLocalIntakeDocument(bidDocumentId);
  return getLocalBidComparison(specDocumentId);
}
