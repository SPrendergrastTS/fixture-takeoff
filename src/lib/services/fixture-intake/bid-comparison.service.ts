import type {
  BidDocumentComparison,
  BidFixtureDecisionRecord,
  BidFixtureLinkRecord,
  BidFixtureLinkKind,
  BidFixtureComparison,
  BidDecisionReadiness,
  BidOemComparison,
  BidFeatureComparisonRow,
  BidFeatureComparisonStatus,
  BidValidationBlocker,
} from "@/lib/fixture-intake/bids";
import type {
  ExtractionResult,
  EvidenceItem,
  FixtureSeed,
  IntakeDocument,
} from "@/lib/fixture-intake/types";
import type {
  ResolvedFixture,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";

export type BidLinkRecord = {
  specDocumentId: string;
  bidDocumentId: string;
  uploadedAt: string;
  vendorName?: string | null;
  fixtureDecisions?: Record<string, BidFixtureDecisionRecord>;
  fixtureLinks?: Record<string, BidFixtureLinkRecord>;
};

type BidCommercialTerms = BidDocumentComparison["fixtures"][number]["commercial"];
type SpecModelIndex = Map<string, FixtureSeed[]>;
type BidFixtureSpecMatch = { fixture: FixtureSeed | null; kind: BidFixtureLinkKind };

const GENERIC_BIDDER_NAME_WORDS = new Set([
  "bid",
  "bids",
  "cut",
  "data",
  "datasheet",
  "fixture",
  "fixtures",
  "lookbook",
  "package",
  "price",
  "pricing",
  "proposal",
  "quote",
  "quotation",
  "ref",
  "reference",
  "sale",
  "schedule",
  "sheet",
  "spec",
  "specification",
  "submittal",
  "terms",
]);

export function buildBidDocumentComparison(input: {
  bid: ExtractionResult;
  link: BidLinkRecord;
  specFixtures: FixtureSeed[];
  specOemResults: ResolvedFixture[];
  bidSpecFindResults: SpecFindResult[];
  bidOemResults: ResolvedFixture[];
}): BidDocumentComparison {
  const specByNormalizedTag = new Map<string, FixtureSeed>();
  const specByFixtureId = new Map(input.specFixtures.map((fixture) => [fixture.fixtureId, fixture]));
  const specOemByFixtureId = new Map(
    input.specOemResults.map((result) => [result.fixtureId, result])
  );
  const bidSpecFindByFixtureId = new Map(
    input.bidSpecFindResults.map((result) => [result.fixtureId, result])
  );
  const bidOemByFixtureId = new Map(
    input.bidOemResults.map((result) => [result.fixtureId, result])
  );
  const specByNormalizedModel: SpecModelIndex = new Map();

  for (const fixture of input.specFixtures) {
    for (const tag of fixtureTagCandidates(fixture.tag)) {
      if (!specByNormalizedTag.has(tag)) specByNormalizedTag.set(tag, fixture);
    }
    for (const model of fixtureModelCandidates(
      fixture,
      specOemByFixtureId.get(fixture.fixtureId) ?? null
    )) {
      addSpecModelIndexEntry(specByNormalizedModel, model, fixture);
    }
  }

  const bidFixtures = bidFixturesForComparison({
    bid: input.bid,
    specFixtures: input.specFixtures,
  });
  const explicitEvidenceVendorName = inferBidVendorNameFromFixtureEvidence(input.bid.fixtures);
  const inferredVendorName =
    explicitEvidenceVendorName ?? inferBidVendorName(input.bid.document, input.bid.fixtures);
  const linkedVendorName = cleanBidderName(input.link.vendorName);
  const vendorName = pickBidVendorName({
    document: input.bid.document,
    explicitEvidenceVendorName,
    inferredVendorName,
    linkedVendorName,
  });
  const fixtures = bidFixtures.flatMap((rawBidFixture, sourceIndex) => {
    const bidFixture = withBidFixtureMetadata(rawBidFixture, {
      bidderCompany: vendorName,
      bidderContact: bidContactSummaryFromFixtures(input.bid.fixtures),
      bidTimestamp: input.link.uploadedAt,
      document: input.bid.document,
    });
    const decisionRecord = input.link.fixtureDecisions?.[bidFixture.fixtureId];
    const manualLink = input.link.fixtureLinks?.[bidFixture.fixtureId];
    const bidSpecFindResult = bidSpecFindByFixtureId.get(bidFixture.fixtureId) ?? null;
    const bidOemResult = bidOemByFixtureId.get(bidFixture.fixtureId) ?? null;
    const match = matchBidFixtureToSpecFixture({
      bidFixture,
      specByNormalizedTag,
      specByFixtureId,
      specByNormalizedModel,
      bidOemResult,
      manualLink,
    });
    const matches =
      match.fixture || manualLink
        ? [match]
        : bidParentTagChildSpecMatches({
            bidFixture,
            bidOemResult,
            specFixtures: input.specFixtures,
            specOemByFixtureId,
          });
    const resolvedMatches = matches.length > 0 ? matches : [match];

    return resolvedMatches.map((resolvedMatch) => {
      const specOemResult = resolvedMatch.fixture
        ? specOemByFixtureId.get(resolvedMatch.fixture.fixtureId) ?? null
        : null;
      const oemComparison = compareBidOemToSpecOem({
        linked: Boolean(resolvedMatch.fixture),
        specOemResult,
        bidOemResult,
      });
      const commercial = commercialTermsFromFixture(bidFixture, resolvedMatch.fixture);
      const featureRows = buildFeatureRows({
        specFixture: resolvedMatch.fixture,
        bidFixture,
        specOemResult,
        bidOemResult,
        commercial,
      });
      const blockers = bidValidationBlockers(featureRows);

      return {
        comparison: {
          bidDocumentId: input.bid.document.id,
          bidFixtureId: bidFixture.fixtureId,
          bidFixture,
          linkedSpecFixtureId: resolvedMatch.fixture?.fixtureId ?? null,
          linkedSpecTag: resolvedMatch.fixture?.tag ?? null,
          linkKind: resolvedMatch.kind,
          bidRank: normalizeBidFixtureRank(manualLink?.rank),
          specFixture: resolvedMatch.fixture,
          specOemResult,
          bidSpecFindResult,
          bidOemResult,
          oemComparison,
          decisionReadiness: bidDecisionReadiness(oemComparison, blockers),
          featureRows,
          blockers,
          commercial,
          decision: decisionRecord?.decision ?? "pending",
          decisionNote: decisionRecord?.note ?? null,
        },
        sourceIndex,
      };
    });
  });
  const sortedFixtures = consolidateBidPackageRevisionComparisons(
    [...fixtures]
    .sort(
      (a, b) =>
        compareBidFixtureRows(a.comparison, b.comparison) || a.sourceIndex - b.sourceIndex
    )
      .map((entry) => entry.comparison)
  );

  return {
    document: input.bid.document,
    uploadedAt: input.link.uploadedAt,
    vendorName,
    fixtures: sortedFixtures,
    summary: {
      totalFixtures: sortedFixtures.length,
      linkedFixtures: sortedFixtures.filter((fixture) => fixture.linkKind !== "unmatched").length,
      unresolvedOemFixtures: sortedFixtures.filter((fixture) => !fixture.bidOemResult).length,
      pricedFixtures: sortedFixtures.filter(
        (fixture) => fixture.commercial.unitPrice || fixture.commercial.extendedPrice
      ).length,
      decisionReadyFixtures: sortedFixtures.filter((fixture) => fixture.decisionReadiness.ready).length,
      reviewRequiredFixtures: sortedFixtures.filter((fixture) => !fixture.decisionReadiness.ready).length,
      promotedFixtures: sortedFixtures.filter((fixture) => fixture.decision === "promoted").length,
      eliminatedFixtures: sortedFixtures.filter((fixture) => fixture.decision === "eliminated").length,
      featureMismatchFixtures: sortedFixtures.filter((fixture) =>
        fixture.featureRows.some((row) => row.status === "mismatch")
      ).length,
      commercialGapFixtures: sortedFixtures.filter((fixture) =>
        fixture.featureRows.some(
          (row) => row.group === "commercial" && row.status === "missing_bid"
        )
      ).length,
    },
  };
}

export function consolidateBidPackageRevisionComparisons(
  fixtures: BidFixtureComparison[]
): BidFixtureComparison[] {
  const grouped = new Map<string, { fixtures: BidFixtureComparison[]; firstIndex: number }>();
  const passthrough: Array<{ fixture: BidFixtureComparison; index: number }> = [];

  fixtures.forEach((fixture, index) => {
    const key = bidPackageRevisionGroupKey(fixture);
    if (!key) {
      passthrough.push({ fixture, index });
      return;
    }
    const group = grouped.get(key) ?? { fixtures: [], firstIndex: index };
    group.fixtures.push(fixture);
    grouped.set(key, group);
  });

  const consolidated = [...passthrough];
  for (const group of grouped.values()) {
    if (group.fixtures.length < 2) {
      consolidated.push(...group.fixtures.map((fixture, offset) => ({
        fixture,
        index: group.firstIndex + offset,
      })));
      continue;
    }
    consolidated.push({
      fixture: mergeBidPackageRevisionFixtureGroup(group.fixtures),
      index: group.firstIndex,
    });
  }

  return consolidated
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.fixture);
}

function bidPackageRevisionGroupKey(fixture: BidFixtureComparison): string | null {
  const fixtureIdentity =
    fixture.linkedSpecFixtureId?.trim() ||
    normalizeFixtureTag(fixture.linkedSpecTag) ||
    normalizeFixtureTag(fixture.bidFixture.tag);
  if (!fixtureIdentity) return null;

  const modelIdentity =
    normalizeFixtureModel(fixture.bidFixture.modelNumberRaw) ||
    normalizeFixtureModel(fixture.bidFixture.modelNumberCleanGuess) ||
    normalizeFixtureModel(fixture.bidOemResult?.finalModelNumber) ||
    normalizeFixtureModel(fixture.bidOemResult?.modelNumberRaw);
  if (!modelIdentity) return null;

  const manufacturerIdentity =
    normalizeBidIdentityText(fixture.bidFixture.manufacturerRaw) ||
    normalizeBidIdentityText(fixture.bidFixture.manufacturerNormalized) ||
    "unknown";

  return [fixtureIdentity, manufacturerIdentity, modelIdentity].join("\0");
}

function mergeBidPackageRevisionFixtureGroup(
  fixtures: BidFixtureComparison[]
): BidFixtureComparison {
  const primary = [...fixtures].sort(compareBidPackageRevisionFixtures)[0] ?? fixtures[0]!;
  const otherFixtures = fixtures.filter((fixture) => fixture !== primary);
  if (otherFixtures.length === 0) return primary;

  const revisionSummary = bidPackageRevisionSummary(fixtures, primary);
  const notes = mergeCommercialNotes(
    primary.commercial.notes,
    `Consolidated ${fixtures.length} matching bid source rows for this fixture; selected ${bidFixtureSourceLabel(primary)}.`,
    revisionSummary
  );
  const technicalAttributes = {
    ...primary.bidFixture.technicalAttributes,
    bidNotes: notes,
    bidSourceRevisionCount: String(fixtures.length),
    bidSourceRevisionSummary: revisionSummary,
  };

  return {
    ...primary,
    bidFixture: {
      ...primary.bidFixture,
      technicalAttributes,
      sourceEvidence: [
        ...primary.bidFixture.sourceEvidence,
        ...otherFixtures.flatMap((fixture) => fixture.bidFixture.sourceEvidence),
      ],
    },
    commercial: {
      ...primary.commercial,
      notes,
    },
  };
}

function compareBidPackageRevisionFixtures(
  a: BidFixtureComparison,
  b: BidFixtureComparison
): number {
  return (
    bidPackageRevisionScore(b) - bidPackageRevisionScore(a) ||
    bidPackageVersionScore(b) - bidPackageVersionScore(a) ||
    bidPackageCompletenessScore(b) - bidPackageCompletenessScore(a) ||
    bidPackageTimestampScore(b) - bidPackageTimestampScore(a)
  );
}

function bidPackageRevisionScore(fixture: BidFixtureComparison): number {
  const specQuantity = fixture.specFixture?.quantity;
  const bidQuantity = fixture.commercial.quantity ?? fixture.bidFixture.quantity;
  if (specQuantity != null && bidQuantity != null && Math.abs(specQuantity - bidQuantity) < 0.001) {
    return 1000;
  }
  if (bidQuantity != null && bidQuantity > 0) return Math.min(500, bidQuantity);
  return 0;
}

function bidPackageCompletenessScore(fixture: BidFixtureComparison): number {
  let score = 0;
  if (fixture.bidFixture.manufacturerRaw?.trim()) score += 10;
  if (fixture.bidFixture.modelNumberRaw?.trim() || fixture.bidFixture.modelNumberCleanGuess?.trim()) {
    score += 10;
  }
  if (fixture.commercial.extendedPrice?.trim()) score += 8;
  if (fixture.commercial.unitPrice?.trim()) score += 5;
  if (fixture.commercial.notes?.trim()) score += 4;
  if (fixture.bidFixture.sourceEvidence.length > 0) {
    score += Math.min(10, fixture.bidFixture.sourceEvidence.length);
  }
  return score;
}

function bidPackageVersionScore(fixture: BidFixtureComparison): number {
  let best = 0;
  for (const label of bidFixtureSourceLabels(fixture)) {
    for (const match of label.matchAll(/\b(?:rev(?:ision)?|version|ver|v|issue)[\s_.-]*(\d{1,3})\b/gi)) {
      const value = Number.parseInt(match[1] ?? "", 10);
      if (Number.isFinite(value)) best = Math.max(best, value);
    }
    for (const match of label.matchAll(/[_\-.]v(\d{1,3})\b/gi)) {
      const value = Number.parseInt(match[1] ?? "", 10);
      if (Number.isFinite(value)) best = Math.max(best, value);
    }
  }
  return best;
}

function bidPackageTimestampScore(fixture: BidFixtureComparison): number {
  const value = fixture.bidFixture.technicalAttributes.bidTimestamp;
  if (typeof value !== "string" || !value.trim()) return 0;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time / 1000 : 0;
}

function bidPackageRevisionSummary(
  fixtures: BidFixtureComparison[],
  primary: BidFixtureComparison
): string {
  return fixtures
    .map((fixture) => {
      const selected = fixture === primary ? "selected" : "alternate";
      const quantity = fixture.commercial.quantity ?? fixture.bidFixture.quantity;
      const parts = [
        bidFixtureSourceLabel(fixture),
        quantity != null ? `qty ${quantity}` : null,
        fixture.commercial.unitPrice ? `unit ${fixture.commercial.unitPrice}` : null,
        fixture.commercial.extendedPrice ? `total ${fixture.commercial.extendedPrice}` : null,
        selected,
      ].filter((value): value is string => Boolean(value));
      return parts.join(" - ");
    })
    .join("; ");
}

function bidFixtureSourceLabel(fixture: BidFixtureComparison): string {
  return bidFixtureSourceLabels(fixture)[0] ?? fixture.bidDocumentId;
}

function bidFixtureSourceLabels(fixture: BidFixtureComparison): string[] {
  const labels = new Set<string>();
  for (const item of fixture.bidFixture.sourceEvidence) {
    const source = item.sourceFile?.trim();
    if (source) labels.add(source);
  }
  return [...labels];
}

function normalizeBidIdentityText(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  return text.toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function withBidFixtureMetadata(
  fixture: FixtureSeed,
  input: {
    bidderCompany: string | null;
    bidderContact: string | null;
    bidTimestamp: string | null;
    document: IntakeDocument;
  }
): FixtureSeed {
  const ownContact = bidContactSummaryFromFixture(fixture);
  const values = [
    {
      fieldName: "bidderCompany",
      label: "Bidder company",
      value: stringAttr(fixture.technicalAttributes.bidderCompany) ?? input.bidderCompany,
    },
    {
      fieldName: "bidderContact",
      label: "Bidder contact",
      value: stringAttr(fixture.technicalAttributes.bidderContact) ?? ownContact ?? input.bidderContact,
    },
    {
      fieldName: "bidTimestamp",
      label: "Bid timestamp",
      value: stringAttr(fixture.technicalAttributes.bidTimestamp) ?? input.bidTimestamp,
    },
  ];

  const technicalAttributes = { ...fixture.technicalAttributes };
  const sourceEvidence = [...fixture.sourceEvidence];
  let changed = false;

  for (const item of values) {
    if (!item.value) continue;
    if (technicalAttributes[item.fieldName as keyof typeof technicalAttributes] !== item.value) {
      technicalAttributes[item.fieldName as keyof typeof technicalAttributes] = item.value;
      changed = true;
    }
    if (!hasBidMetadataEvidence(sourceEvidence, item.fieldName, item.value)) {
      sourceEvidence.push({
        id: null,
        fieldName: item.fieldName,
        value: item.value,
        rawText: `${item.label}: ${item.value}`,
        sourceFile: input.document.filename,
        page: null,
        sheet: null,
        row: null,
        column: null,
        inferred: true,
        extractor: "bid-comparison",
      });
      changed = true;
    }
  }

  if (!changed) return fixture;
  return {
    ...fixture,
    technicalAttributes,
    sourceEvidence,
  };
}

function hasBidMetadataEvidence(
  evidence: EvidenceItem[],
  fieldName: string,
  value: string
): boolean {
  const normalizedField = fieldName.toLowerCase();
  const normalizedValue = value.trim().toLowerCase();
  return evidence.some(
    (item) =>
      item.fieldName.trim().toLowerCase() === normalizedField &&
      (item.value?.trim().toLowerCase() ?? "") === normalizedValue
  );
}

function bidContactSummaryFromFixtures(fixtures: FixtureSeed[]): string | null {
  for (const fixture of fixtures) {
    const summary = bidContactSummaryFromFixture(fixture);
    if (summary) return summary;
  }
  return null;
}

function bidContactSummaryFromFixture(fixture: FixtureSeed): string | null {
  const contacts = fixture.contacts ?? [];
  for (const contact of contacts) {
    const summary = bidContactSummaryFromRecord(contact);
    if (summary) return summary;
  }
  return null;
}

function bidContactSummaryFromRecord(contact: Record<string, string>): string | null {
  const name = bidContactRecordValue(contact, ["name", "contact", "contactName"]);
  const email = bidContactRecordValue(contact, ["email", "emailAddress", "e mail"]);
  const phone = bidContactRecordValue(contact, [
    "phone",
    "telephone",
    "tel",
    "tel no",
    "tel no.",
    "phoneNumber",
  ]);
  const parts = [name, email, phone].filter((value): value is string => Boolean(value));
  return parts.length > 0 ? parts.join(" | ") : null;
}

function bidContactRecordValue(
  contact: Record<string, string>,
  keys: string[]
): string | null {
  const normalizedKeys = new Set(keys.map((key) => key.toLowerCase().replace(/[^a-z0-9]+/g, "")));
  for (const [field, value] of Object.entries(contact)) {
    const normalizedField = field.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (!normalizedKeys.has(normalizedField)) continue;
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function bidFixturesForComparison(input: {
  bid: ExtractionResult;
  specFixtures: FixtureSeed[];
}): FixtureSeed[] {
  const packageTagFixture = bidPackageTagFixture(input.bid.document.filename, input.specFixtures);
  const extracted = rollUpBidQuoteComponentFixtures(input.bid.fixtures);

  if (!packageTagFixture) return extracted;

  if (extracted.length === 0) {
    return [buildBidPackageFixture(input.bid.document, packageTagFixture)];
  }

  return extracted.map((fixture) =>
    fixtureTagCandidates(fixture.tag).length > 0
      ? fixture
      : {
          ...fixture,
          tag: packageTagFixture.tag,
          sourceEvidence: [
            ...fixture.sourceEvidence,
            bidPackageTagEvidence(input.bid.document, packageTagFixture),
          ],
        }
  );
}

function bidPackageTagFixture(
  filename: string,
  specFixtures: FixtureSeed[]
): FixtureSeed | null {
  const specByTag = new Map<string, FixtureSeed>();
  for (const fixture of specFixtures) {
    for (const tag of fixtureTagCandidates(fixture.tag)) {
      if (!specByTag.has(tag)) specByTag.set(tag, fixture);
    }
  }

  for (const tag of bidPackageTagCandidates(filename)) {
    const match = specByTag.get(tag);
    if (match) return match;
  }
  return null;
}

function bidPackageTagCandidates(filename: string): string[] {
  const candidates = new Set<string>();
  const parts = [
    filename,
    ...filename.split(/[\\/]+/),
  ];
  for (const part of parts) {
    const matches = part.matchAll(
      /\b(?:REF|REFERENCE|TYPE|FIXTURE|TAG|ITEM|LINE)\s*[:#.-]?\s*([A-Z]{1,4}\s*[-.]?\s*\d+[A-Z]?)\b/gi
    );
    for (const match of matches) {
      for (const tag of fixtureTagCandidates(match[1])) {
        candidates.add(tag);
      }
    }
  }
  return [...candidates];
}

function buildBidPackageFixture(
  document: IntakeDocument,
  specFixture: FixtureSeed
): FixtureSeed {
  const tag = specFixture.tag?.trim() || "Untagged";
  return {
    fixtureId: `${document.id}-package-${normalizeFixtureTag(tag) ?? tag}`,
    tag,
    manufacturerRaw: null,
    manufacturerNormalized: null,
    modelNumberRaw: null,
    modelNumberCleanGuess: null,
    description: `Bid package references ${tag}.`,
    quantity: null,
    technicalAttributes: {
      bidPackageSource: "filename",
    },
    contacts: [],
    sourceEvidence: [bidPackageTagEvidence(document, specFixture)],
    confidence: {
      requiredFields: 0.3,
      modelConfidence: 0,
      quantityConfidence: 0,
      overall: 0.3,
    },
    status: "needs_review",
    searchHints: [],
  };
}

function bidPackageTagEvidence(
  document: IntakeDocument,
  specFixture: FixtureSeed
): EvidenceItem {
  const tag = specFixture.tag?.trim() || "Untagged";
  return {
    id: null,
    fieldName: "tag",
    value: tag,
    rawText: `Bid package filename references ${tag}: ${document.filename}`,
    sourceFile: document.filename,
    page: null,
    sheet: null,
    row: null,
    column: null,
    inferred: true,
    extractor: "bid-package-filename",
  };
}

function rollUpBidQuoteComponentFixtures(fixtures: FixtureSeed[]): FixtureSeed[] {
  const grouped = new Map<string, { fixtures: FixtureSeed[]; firstIndex: number }>();
  const passthrough: Array<{ fixture: FixtureSeed; index: number }> = [];

  fixtures.forEach((fixture, index) => {
    const key = bidQuoteComponentGroupKey(fixture);
    if (!key) {
      passthrough.push({ fixture, index });
      return;
    }
    const group = grouped.get(key) ?? { fixtures: [], firstIndex: index };
    group.fixtures.push(fixture);
    grouped.set(key, group);
  });

  const rolled = [...passthrough];
  for (const group of grouped.values()) {
    if (shouldRollUpBidQuoteGroup(group.fixtures)) {
      rolled.push({ fixture: rollUpBidQuoteGroup(group.fixtures), index: group.firstIndex });
    } else {
      rolled.push(...group.fixtures.map((fixture, offset) => ({
        fixture,
        index: group.firstIndex + offset,
      })));
    }
  }

  return rolled
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.fixture);
}

function bidQuoteComponentGroupKey(fixture: FixtureSeed): string | null {
  const normalizedTag = fixtureTagCandidates(fixture.tag).at(0) ?? normalizeFixtureTag(fixture.tag);
  if (!normalizedTag) return null;
  const sourceFile = primaryQuoteSourceFile(fixture);
  if (!sourceFile) return null;
  return `${normalizedTag}\0${sourceFile.trim().toLowerCase()}`;
}

function hasCommercialBidPricing(fixture: FixtureSeed): boolean {
  const commercial = commercialTermsFromFixture(fixture);
  return Boolean(commercial.unitPrice || commercial.extendedPrice);
}

function primaryQuoteSourceFile(fixture: FixtureSeed): string | null {
  const quoteEvidence = fixture.sourceEvidence.find((item) =>
    isBidQuoteLineEvidence(item.rawText)
  );
  return quoteEvidence?.sourceFile?.trim() || null;
}

function isBidQuoteLineEvidence(value: string): boolean {
  return /^(?:Quote|Pricing engine|Email bid reference) row\b/i.test(value.trim());
}

function shouldRollUpBidQuoteGroup(fixtures: FixtureSeed[]): boolean {
  if (fixtures.length < 2) return false;
  if (!fixtures.every((fixture) => primaryQuoteSourceFile(fixture))) return false;
  return fixtures.some(hasCommercialBidPricing);
}

function rollUpBidQuoteGroup(fixtures: FixtureSeed[]): FixtureSeed {
  const primary = primaryBidQuoteFixture(fixtures);
  const identity = bidQuoteRollUpIdentity(primary, fixtures);
  const technicalAttributes = mergedBidQuoteTechnicalAttributes(fixtures, primary);
  const commercialLines = fixtures.map((fixture) => ({
    fixture,
    commercial: commercialTermsFromFixture(fixture),
    accessory: isBidAccessoryOrComponentFixture(fixture),
  }));
  const pricedCommercialLines = commercialLines.filter((line) =>
    hasCommercialTermsPricing(line.commercial)
  );
  const pricedLines = commercialLines.flatMap((line) => {
    const extended = moneyNumber(line.commercial.extendedPrice);
    if (extended == null) return [];
    return [{ ...line, extended }];
  });
  const totalExtended = pricedLines.reduce((total, line) => total + line.extended, 0);
  const mainQuantity = pricedCommercialLines
    .filter((line) => !line.accessory)
    .reduce((total, line) => total + (line.commercial.quantity ?? 0), 0);
  const fallbackQuantity = pricedCommercialLines.reduce(
    (total, line) => total + (line.commercial.quantity ?? 0),
    0
  );
  const quantity = mainQuantity > 0 ? mainQuantity : fallbackQuantity > 0 ? fallbackQuantity : null;
  const sampleMoney = pricedLines[0]?.commercial.extendedPrice ?? null;
  const unitPrice =
    quantity && totalExtended > 0
      ? formatBidMoney(totalExtended / quantity, sampleMoney)
      : stringAttr(primary.technicalAttributes.bidUnitPrice);
  const extendedPrice =
    totalExtended > 0
      ? formatBidMoney(totalExtended, sampleMoney)
      : stringAttr(primary.technicalAttributes.bidExtendedPrice);
  const componentSummary = bidComponentSummary(fixtures);
  const accessorySummary = bidAccessorySummary(commercialLines.filter((line) => line.accessory));
  const bidNotes = mergeCommercialNotes(
    stringAttr(technicalAttributes.bidNotes),
    `Consolidated ${fixtures.length} quote line${fixtures.length === 1 ? "" : "s"}.`,
    accessorySummary ? `Accessories/components: ${accessorySummary}` : null,
    componentSummary
  );

  return {
    ...primary,
    manufacturerRaw: identity.manufacturerRaw,
    manufacturerNormalized: identity.manufacturerNormalized,
    modelNumberRaw: identity.modelNumberRaw,
    modelNumberCleanGuess: identity.modelNumberCleanGuess,
    quantity: quantity ?? primary.quantity,
    description: identity.description,
    contacts: mergedBidQuoteContacts(fixtures),
    searchHints: mergedBidQuoteSearchHints(fixtures),
    scheduleProductImageFileId:
      primary.scheduleProductImageFileId ??
      fixtures.find((fixture) => fixture.scheduleProductImageFileId)?.scheduleProductImageFileId ??
      null,
    technicalAttributes: {
      ...technicalAttributes,
      bidUnitPrice: unitPrice,
      bidExtendedPrice: extendedPrice,
      bidNotes,
      bidComponentCount: String(fixtures.length),
      bidComponentSummary: componentSummary,
      bidAccessorySummary: accessorySummary,
    },
    sourceEvidence: [
      rolledBidEvidence(primary, "quantity", quantity?.toString() ?? ""),
      rolledBidEvidence(primary, "bidUnitPrice", unitPrice ?? ""),
      rolledBidEvidence(primary, "bidExtendedPrice", extendedPrice ?? ""),
      rolledBidEvidence(primary, "bidNotes", bidNotes ?? componentSummary),
      ...fixtures.flatMap((fixture) => fixture.sourceEvidence),
    ].filter((item) => item.value?.trim() || item.rawText.trim()),
    confidence: {
      ...primary.confidence,
      quantityConfidence: Math.max(primary.confidence.quantityConfidence, quantity ? 0.8 : 0.4),
      overall: Math.max(primary.confidence.overall, 0.9),
    },
  };
}

function primaryBidQuoteFixture(fixtures: FixtureSeed[]): FixtureSeed {
  return (
    fixtures.find(
      (fixture) => !isBidAccessoryOrComponentFixture(fixture) && hasCommercialBidPricing(fixture)
    ) ??
    fixtures.find((fixture) => hasCommercialBidPricing(fixture)) ??
    fixtures.find((fixture) => !isBidAccessoryOrComponentFixture(fixture)) ??
    fixtures[0]!
  );
}

function hasCommercialTermsPricing(commercial: BidCommercialTerms): boolean {
  return Boolean(commercial.unitPrice || commercial.extendedPrice);
}

function bidQuoteRollUpIdentity(
  primary: FixtureSeed,
  fixtures: FixtureSeed[]
): Pick<
  FixtureSeed,
  | "manufacturerRaw"
  | "manufacturerNormalized"
  | "modelNumberRaw"
  | "modelNumberCleanGuess"
  | "description"
> {
  const nonAccessory = fixtures.filter((fixture) => !isBidAccessoryOrComponentFixture(fixture));
  const identityFixtures = nonAccessory.length > 0 ? nonAccessory : fixtures;
  const modelNumberRaw = firstBidQuoteText(
    primary.modelNumberRaw,
    ...identityFixtures.map((fixture) => fixture.modelNumberRaw),
    ...fixtures.map((fixture) => fixture.modelNumberRaw)
  );

  return {
    manufacturerRaw: firstBidQuoteText(
      primary.manufacturerRaw,
      ...identityFixtures.map((fixture) => fixture.manufacturerRaw),
      ...fixtures.map((fixture) => fixture.manufacturerRaw)
    ),
    manufacturerNormalized: firstBidQuoteText(
      primary.manufacturerNormalized,
      ...identityFixtures.map((fixture) => fixture.manufacturerNormalized),
      ...fixtures.map((fixture) => fixture.manufacturerNormalized)
    ),
    modelNumberRaw,
    modelNumberCleanGuess:
      firstBidQuoteText(
        primary.modelNumberCleanGuess,
        ...identityFixtures.map((fixture) => fixture.modelNumberCleanGuess),
        ...fixtures.map((fixture) => fixture.modelNumberCleanGuess)
      ) ?? modelNumberRaw,
    description:
      firstBidQuoteText(
        primary.description,
        ...identityFixtures.map((fixture) => fixture.description),
        ...fixtures.map((fixture) => fixture.description)
      ) ?? null,
  };
}

function mergedBidQuoteTechnicalAttributes(
  fixtures: FixtureSeed[],
  primary: FixtureSeed
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...primary.technicalAttributes };
  for (const fixture of fixtures) {
    for (const [key, value] of Object.entries(fixture.technicalAttributes)) {
      if (isBidQuoteComputedRollUpAttribute(key)) continue;
      const nextValue = mergeBidQuoteAttributeValue(merged[key], value);
      if (nextValue != null) merged[key] = nextValue;
    }
  }
  return merged;
}

function isBidQuoteComputedRollUpAttribute(key: string): boolean {
  return /^(?:bidUnitPrice|bidExtendedPrice|bidNotes|bidComponentCount|bidComponentSummary|bidAccessorySummary)$/i.test(
    key
  );
}

function mergeBidQuoteAttributeValue(existing: unknown, next: unknown): unknown {
  const nextText = bidQuoteAttributeText(next);
  if (!nextText) return existing;
  const existingText = bidQuoteAttributeText(existing);
  if (!existingText) return nextText;
  if (existingText.toLowerCase() === nextText.toLowerCase()) return existingText;

  const parts = new Map<string, string>();
  for (const part of [...existingText.split(/\s*;\s*/), ...nextText.split(/\s*;\s*/)]) {
    const value = part.trim();
    if (!value) continue;
    parts.set(value.toLowerCase(), value);
  }
  return [...parts.values()].join("; ");
}

function bidQuoteAttributeText(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return null;
}

function mergedBidQuoteContacts(fixtures: FixtureSeed[]): FixtureSeed["contacts"] {
  const seen = new Set<string>();
  const contacts: FixtureSeed["contacts"] = [];
  for (const fixture of fixtures) {
    for (const contact of fixture.contacts) {
      const key = JSON.stringify(contact);
      if (seen.has(key)) continue;
      seen.add(key);
      contacts.push(contact);
    }
  }
  return contacts;
}

function mergedBidQuoteSearchHints(fixtures: FixtureSeed[]): string[] {
  return [...new Set(fixtures.flatMap((fixture) => fixture.searchHints))];
}

function firstBidQuoteText(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function isBidAccessoryOrComponentFixture(fixture: FixtureSeed): boolean {
  const text = [
    fixture.modelNumberRaw,
    fixture.modelNumberCleanGuess,
    fixture.description,
    ...fixture.sourceEvidence.map((item) => `${item.fieldName} ${item.value ?? ""} ${item.rawText}`),
  ]
    .join(" ")
    .toLowerCase();

  return /\b(accessor(?:y|ies)|holder|socket|connector|profile|channel|u-?channel|mount(?:ing)?\s*(?:profile|channel|bracket|clip|kit|strip)|bracket|clip|cable|lead|led\s*driver|remote\s*driver|driver\s+module|power\s*supply|psu|transformer|feed|end\s*cap|endcap|seal(?:ant|ing)?|glue|shipping|carriage|freight|delivery|overnight)\b/.test(
    text
  );
}

function bidComponentSummary(fixtures: FixtureSeed[]): string {
  return fixtures
    .map((fixture) => {
      const commercial = commercialTermsFromFixture(fixture);
      const label =
        fixture.description?.trim() ||
        fixture.modelNumberRaw?.trim() ||
        fixture.modelNumberCleanGuess?.trim() ||
        fixture.fixtureId;
      const qty = commercial.quantity != null ? `qty ${commercial.quantity}` : "qty -";
      const amount = commercial.extendedPrice ?? commercial.unitPrice ?? "no price";
      return `${label} (${qty}, ${amount})`;
    })
    .join("; ");
}

function bidAccessorySummary(
  lines: Array<{
    fixture: FixtureSeed;
    commercial: BidCommercialTerms;
    accessory: boolean;
  }>
): string | null {
  if (lines.length === 0) return null;
  return lines
    .map((line) => {
      const label =
        line.fixture.description?.trim() ||
        line.fixture.modelNumberRaw?.trim() ||
        line.fixture.modelNumberCleanGuess?.trim() ||
        line.fixture.fixtureId;
      const amount = line.commercial.extendedPrice ?? line.commercial.unitPrice ?? "no price";
      return `${label} (${amount})`;
    })
    .join("; ");
}

function rolledBidEvidence(
  primary: FixtureSeed,
  fieldName: string,
  value: string
): EvidenceItem {
  const firstEvidence = primary.sourceEvidence[0];
  const sourceFile = firstEvidence?.sourceFile ?? "Bid quote";
  return {
    id: null,
    fieldName,
    value,
    rawText: value ? `${fieldName}: ${value}` : "",
    sourceFile,
    page: firstEvidence?.page ?? null,
    sheet: firstEvidence?.sheet ?? null,
    row: null,
    column: null,
    inferred: true,
    extractor: "typescript-intake",
  };
}

function compareBidFixtureRows(a: BidFixtureComparison, b: BidFixtureComparison): number {
  return compareBidFixtureRank(a, b) || rowReviewRank(a) - rowReviewRank(b);
}

function compareBidFixtureRank(a: BidFixtureComparison, b: BidFixtureComparison): number {
  const left = normalizeBidFixtureRank(a.bidRank);
  const right = normalizeBidFixtureRank(b.bidRank);
  if (left == null && right == null) return 0;
  if (left == null) return 1;
  if (right == null) return -1;
  return left - right;
}

function normalizeBidFixtureRank(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function rowReviewRank(comparison: BidFixtureComparison): number {
  if (comparison.decisionReadiness.ready) return 50;
  switch (comparison.decisionReadiness.status) {
    case "needs_link":
      return 0;
    case "needs_oem":
      return 10;
    case "needs_gap_resolution":
      return 20;
    case "review_mismatch":
      return 30;
    case "ready":
      return 50;
  }
}

function bidDecisionReadiness(
  comparison: BidOemComparison,
  blockers: BidValidationBlocker[] = []
): BidDecisionReadiness {
  switch (comparison.status) {
    case "matched":
      if (blockers.some((blocker) => blocker.severity === "blocker")) {
        return {
          status: "review_mismatch",
          label: "Review blockers",
          ready: false,
          reasons: blockers
            .filter((blocker) => blocker.severity === "blocker")
            .map((blocker) => blocker.detail),
        };
      }
      return {
        status: "ready",
        label: "Ready to decide",
        ready: true,
        reasons: ["Bid OEM model matches the linked project spec fixture."],
      };
    case "unlinked":
      return {
        status: "needs_link",
        label: "Link needed",
        ready: false,
        reasons: ["Link this bid row to a project fixture tag before deciding."],
      };
    case "pending_bid_oem":
      return {
        status: "needs_oem",
        label: "OEM pending",
        ready: false,
        reasons: ["Bid fixture still needs spec-sheet lookup and model validation."],
      };
    case "pending_spec_oem":
      return {
        status: "needs_oem",
        label: "Project OEM pending",
        ready: false,
        reasons: ["Linked project fixture still needs spec-sheet lookup and model validation."],
      };
    case "bid_gap":
      return {
        status: "needs_gap_resolution",
        label: "Bid gaps",
        ready: false,
        reasons: [`Complete ${comparison.bidGapCount} bid configurator gap${comparison.bidGapCount === 1 ? "" : "s"}.`],
      };
    case "spec_gap":
      return {
        status: "needs_gap_resolution",
        label: "Project gaps",
        ready: false,
        reasons: [`Complete ${comparison.specGapCount} project configurator gap${comparison.specGapCount === 1 ? "" : "s"}.`],
      };
    case "mismatch":
      return {
        status: "ready",
        label: "Ready to decide",
        ready: true,
        reasons: ["Bid OEM model differs from the linked project spec fixture."],
      };
  }
}

function bidValidationBlockers(featureRows: BidFeatureComparisonRow[]): BidValidationBlocker[] {
  const blockers: BidValidationBlocker[] = [];
  for (const row of featureRows) {
    if (!row.blocker || row.status === "match") continue;
    blockers.push({
      code: `feature_${row.key}`,
      label: `${row.label} ${row.status === "mismatch" ? "mismatch" : "missing"}`,
      detail:
        row.status === "mismatch"
          ? `${row.label} differs: project ${formatFeatureValue(row.specValue)}, bid ${formatFeatureValue(row.bidValue)}.`
          : `${row.label} is missing from the bid row.`,
      severity: row.group === "technical" ? "blocker" : "review",
    });
  }
  return blockers;
}

function buildFeatureRows(input: {
  specFixture: FixtureSeed | null;
  bidFixture: FixtureSeed;
  specOemResult: ResolvedFixture | null;
  bidOemResult: ResolvedFixture | null;
  commercial: BidCommercialTerms;
}): BidFeatureComparisonRow[] {
  const technical: Array<{
    key: string;
    label: string;
    aliases: string[];
    required?: boolean;
  }> = [
    { key: "manufacturer", label: "Manufacturer", aliases: ["manufacturer"], required: true },
    { key: "productFamily", label: "Family", aliases: ["productFamily", "family"] },
    { key: "modelNumber", label: "Model", aliases: ["modelNumber"], required: true },
    { key: "finish", label: "Finish", aliases: ["finish", "color", "colour"] },
    { key: "colorTemp", label: "CCT", aliases: ["colorTemp", "cct", "color temperature"] },
    {
      key: "distribution",
      label: "Distribution",
      aliases: ["distribution", "light distribution", "beam", "beamAngle"],
    },
    { key: "lumens", label: "Lumens", aliases: ["lumens", "lumen", "delivered lumens"] },
    { key: "wattage", label: "Wattage", aliases: ["wattage", "watts", "input watts"] },
    { key: "voltage", label: "Voltage", aliases: ["voltage", "volt"] },
    { key: "mounting", label: "Mounting", aliases: ["mounting", "mount"] },
    { key: "dimming", label: "Dimming", aliases: ["dimming", "control"] },
    { key: "driver", label: "Driver", aliases: ["driver", "power supply"] },
  ];

  const rows = technical.map((feature) =>
    featureRow({
      key: feature.key,
      label: feature.label,
      group: "technical",
      specValue: technicalFeatureValue(
        input.specFixture,
        input.specOemResult,
        feature.key,
        feature.aliases
      ),
      bidValue: technicalFeatureValue(
        input.bidFixture,
        input.bidOemResult,
        feature.key,
        feature.aliases
      ),
      blockerWhenMissing: Boolean(feature.required),
    })
  );

  rows.push(
    featureRow({
      key: "quantity",
      label: "Quantity",
      group: "commercial",
      specValue: input.specFixture?.quantity ?? null,
      bidValue: input.commercial.quantity,
      blockerWhenMissing: false,
    }),
    commercialFeatureRow("unitPrice", "Unit price", input.commercial.unitPrice, true),
    commercialFeatureRow(
      "extendedPrice",
      "Extended price",
      input.commercial.extendedPriceSource === "calculated" ? null : input.commercial.extendedPrice,
      true
    ),
    commercialFeatureRow("leadTime", "Lead time", input.commercial.leadTime, false)
  );

  return rows.filter((row) => row.status !== "unknown");
}

function commercialFeatureRow(
  key: string,
  label: string,
  bidValue: string | number | null,
  blockerWhenMissing: boolean
): BidFeatureComparisonRow {
  return {
    key,
    label,
    group: "commercial",
    specValue: null,
    bidValue,
    status: bidValue == null ? "missing_bid" : "match",
    blocker: blockerWhenMissing && bidValue == null,
  };
}

function featureRow(input: {
  key: string;
  label: string;
  group: "technical" | "commercial";
  specValue: string | number | null;
  bidValue: string | number | null;
  blockerWhenMissing: boolean;
}): BidFeatureComparisonRow {
  const status = featureStatus(input.specValue, input.bidValue);
  return {
    key: input.key,
    label: input.label,
    group: input.group,
    specValue: input.specValue,
    bidValue: input.bidValue,
    status,
    blocker: status === "missing_bid" && input.blockerWhenMissing,
  };
}

function featureStatus(
  specValue: string | number | null,
  bidValue: string | number | null
): BidFeatureComparisonStatus {
  const specComparable = comparableFeatureValue(specValue);
  const bidComparable = comparableFeatureValue(bidValue);
  if (!specComparable && !bidComparable) return "unknown";
  if (specComparable && !bidComparable) return "missing_bid";
  if (!specComparable && bidComparable) return "missing_spec";
  return specComparable === bidComparable ? "match" : "mismatch";
}

function technicalFeatureValue(
  fixture: FixtureSeed | null,
  oem: ResolvedFixture | null,
  key: string,
  aliases: string[]
): string | null {
  if (key === "manufacturer") {
    return (
      oem?.manufacturer?.trim() ||
      fixture?.manufacturerNormalized?.trim() ||
      fixture?.manufacturerRaw?.trim() ||
      null
    );
  }
  if (key === "productFamily") {
    return oem?.productFamily?.trim() || null;
  }
  if (key === "modelNumber") {
    return displayModelNumber(oem) || fixture?.modelNumberCleanGuess || fixture?.modelNumberRaw || null;
  }

  const fromOem = pickResolvedAttribute(oem, aliases);
  if (fromOem) return fromOem;
  return pickFixtureAttribute(fixture, aliases);
}

function pickResolvedAttribute(oem: ResolvedFixture | null, aliases: string[]): string | null {
  if (!oem) return null;
  for (const [field, value] of Object.entries(oem.resolvedAttributes ?? {})) {
    if (!aliases.some((alias) => sameFeatureKey(field, alias))) continue;
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  for (const segment of oem.configuratorMirror?.segments ?? []) {
    if (!aliases.some((alias) => sameFeatureKey(segment.name, alias))) continue;
    const value = segment.selectedValue?.trim();
    if (value) return value;
  }
  return null;
}

function pickFixtureAttribute(fixture: FixtureSeed | null, aliases: string[]): string | null {
  if (!fixture) return null;
  const attrs = fixture.technicalAttributes as Record<string, unknown>;
  for (const [field, value] of Object.entries(attrs)) {
    if (!aliases.some((alias) => sameFeatureKey(field, alias))) continue;
    const trimmed = typeof value === "string" ? value.trim() : String(value ?? "").trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function sameFeatureKey(a: string, b: string): boolean {
  return a.toLowerCase().replace(/[^a-z0-9]+/g, "") ===
    b.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function comparableFeatureValue(value: string | number | null): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed || /^(?:n\/?a|none|unknown|tbd|tbc)$/i.test(trimmed)) return null;
  return trimmed.toUpperCase().replace(/[^A-Z0-9.]+/g, "");
}

function formatFeatureValue(value: string | number | null): string {
  return value == null || String(value).trim() === "" ? "missing" : String(value);
}

function compareBidOemToSpecOem(input: {
  linked: boolean;
  specOemResult: ResolvedFixture | null;
  bidOemResult: ResolvedFixture | null;
}): BidOemComparison {
  const specModelNumber = displayModelNumber(input.specOemResult);
  const bidModelNumber = displayModelNumber(input.bidOemResult);
  const specGapCount = gapCount(input.specOemResult);
  const bidGapCount = gapCount(input.bidOemResult);

  if (!input.linked) {
    return {
      status: "unlinked",
      label: "Link bid fixture",
      specModelNumber,
      bidModelNumber,
      specGapCount,
      bidGapCount,
    };
  }
  if (!input.bidOemResult) {
    return {
      status: "pending_bid_oem",
      label: "Bid OEM pending",
      specModelNumber,
      bidModelNumber,
      specGapCount,
      bidGapCount,
    };
  }
  if (!input.specOemResult) {
    return {
      status: "pending_spec_oem",
      label: "Project OEM pending",
      specModelNumber,
      bidModelNumber,
      specGapCount,
      bidGapCount,
    };
  }
  if (bidGapCount > 0) {
    return {
      status: "bid_gap",
      label: `${bidGapCount} bid gap${bidGapCount === 1 ? "" : "s"}`,
      specModelNumber,
      bidModelNumber,
      specGapCount,
      bidGapCount,
    };
  }
  if (specGapCount > 0) {
    return {
      status: "spec_gap",
      label: `${specGapCount} project gap${specGapCount === 1 ? "" : "s"}`,
      specModelNumber,
      bidModelNumber,
      specGapCount,
      bidGapCount,
    };
  }

  const specComparable = comparableModelNumber(specModelNumber);
  const bidComparable = comparableModelNumber(bidModelNumber);
  const matched = Boolean(specComparable && bidComparable && specComparable === bidComparable);
  return {
    status: matched ? "matched" : "mismatch",
    label: matched ? "Matches project spec" : "Differs from project spec",
    specModelNumber,
    bidModelNumber,
    specGapCount,
    bidGapCount,
  };
}

function displayModelNumber(result: ResolvedFixture | null): string | null {
  return (
    result?.configuratorMirror?.assembledModelNumber?.trim() ||
    result?.finalModelNumber?.trim() ||
    result?.modelNumberRaw?.trim() ||
    null
  );
}

function gapCount(result: ResolvedFixture | null): number {
  if (!result) return 0;
  return result.configuratorMirror?.gapCount ?? result.unresolvedPlaceholders.length;
}

function comparableModelNumber(value: string | null): string | null {
  const normalized = value
    ?.replace(/__[^_\s]+(?:_[^_\s]+)*_UNKNOWN__/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
  return normalized || null;
}

function commercialTermsFromFixture(
  fixture: FixtureSeed,
  basisFixture: FixtureSeed | null = null
): BidCommercialTerms {
  const attrs = fixture.technicalAttributes as Record<string, unknown>;
  const evidenceTerms = commercialTermsFromEvidence(fixture);
  const bidQuantity = positiveCommercialQuantity(fixture.quantity ?? evidenceTerms.quantity ?? null);
  const unitPrice = evidenceTerms.unitPrice ?? stringAttr(attrs.bidUnitPrice);
  const extendedPrice = evidenceTerms.extendedPrice ?? stringAttr(attrs.bidExtendedPrice);

  return normalizeCommercialTermsForLeveling({
    terms: {
      quantity: bidQuantity,
      unitPrice,
      extendedPrice,
      quantitySource: bidQuantity != null ? "bid" : null,
      unitPriceSource: unitPrice ? "bid" : null,
      extendedPriceSource: extendedPrice ? "bid" : null,
      leadTime: evidenceTerms.leadTime ?? stringAttr(attrs.bidLeadTime),
      alternate: evidenceTerms.alternate ?? stringAttr(attrs.bidAlternate),
      notes: evidenceTerms.notes ?? stringAttr(attrs.bidNotes),
    },
    basisFixture,
  });
}

function normalizeCommercialTermsForLeveling(input: {
  terms: BidCommercialTerms;
  basisFixture: FixtureSeed | null;
}): BidCommercialTerms {
  const basisQuantity = positiveCommercialQuantity(input.basisFixture?.quantity ?? null);
  const bidQuantity = positiveCommercialQuantity(input.terms.quantity);
  const inferredQuantity =
    bidQuantity == null ? inferBidQuantityFromPriceMath(input.terms) : null;
  const quantity = bidQuantity ?? inferredQuantity ?? basisQuantity;
  const quantitySource =
    bidQuantity != null
      ? "bid"
      : inferredQuantity != null
        ? "inferred"
        : basisQuantity != null
          ? "bod"
          : null;
  const sampleMoney = input.terms.unitPrice ?? input.terms.extendedPrice;
  const sourceExtended = moneyNumber(input.terms.extendedPrice);
  let unitPrice = input.terms.unitPrice;
  let unitPriceSource = input.terms.unitPriceSource ?? (unitPrice ? "bid" : null);
  let extendedPrice = input.terms.extendedPrice;
  let extendedPriceSource = input.terms.extendedPriceSource ?? (extendedPrice ? "bid" : null);

  const unitDerivationQuantity = bidQuantity ?? inferredQuantity ?? basisQuantity;
  if (!unitPrice && sourceExtended != null && unitDerivationQuantity != null) {
    unitPrice = formatBidMoney(sourceExtended / unitDerivationQuantity, sampleMoney);
    unitPriceSource = "calculated";
  }

  const unitAmount = moneyNumber(unitPrice);
  if (unitAmount != null && quantity != null) {
    const calculatedExtendedPrice = formatBidMoney(unitAmount * quantity, sampleMoney ?? unitPrice);
    if (!extendedPrice || quantitySource === "bod") {
      extendedPrice = calculatedExtendedPrice;
      extendedPriceSource = "calculated";
    }
  }

  return {
    quantity,
    unitPrice,
    extendedPrice,
    quantitySource,
    unitPriceSource,
    extendedPriceSource,
    leadTime: input.terms.leadTime,
    alternate: input.terms.alternate,
    notes: commercialLevelingNotes({
      notes: input.terms.notes,
      basisQuantity: quantitySource === "bod" ? basisQuantity : null,
      inferredQuantity,
      unitPriceSource,
      extendedPriceSource,
    }),
  };
}

function positiveCommercialQuantity(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function inferBidQuantityFromPriceMath(terms: BidCommercialTerms): number | null {
  const unit = moneyNumber(terms.unitPrice);
  const extended = moneyNumber(terms.extendedPrice);
  if (unit == null || extended == null || unit <= 0 || extended <= 0) return null;

  const rawQuantity = extended / unit;
  const rounded = Math.round(rawQuantity);
  const tolerance = Math.max(0.02, rawQuantity * 0.002);
  if (
    rounded > 0 &&
    rounded <= 100_000 &&
    Math.abs(rawQuantity - rounded) <= tolerance
  ) {
    return rounded;
  }
  return null;
}

function commercialLevelingNotes(input: {
  notes: string | null;
  basisQuantity: number | null;
  inferredQuantity: number | null;
  unitPriceSource: BidCommercialTerms["unitPriceSource"];
  extendedPriceSource: BidCommercialTerms["extendedPriceSource"];
}): string | null {
  return mergeCommercialNotes(
    input.notes,
    input.basisQuantity != null
      ? `Leveled using BOD quantity ${input.basisQuantity}.`
      : null,
    input.inferredQuantity != null
      ? `Quantity inferred from bid unit and extended price: ${input.inferredQuantity}.`
      : null,
    input.unitPriceSource === "calculated"
      ? "Unit price calculated from extended price and quantity."
      : null,
    input.extendedPriceSource === "calculated"
      ? "Extended price calculated from unit price and quantity."
      : null
  );
}

function mergeCommercialNotes(...notes: Array<string | null | undefined>): string | null {
  const normalized = new Set<string>();
  const parts: string[] = [];
  for (const note of notes) {
    const trimmed = note?.trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (normalized.has(key)) continue;
    normalized.add(key);
    parts.push(trimmed);
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

function stringAttr(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function commercialTermsFromEvidence(fixture: FixtureSeed): Partial<BidCommercialTerms> {
  const structured = structuredCommercialTermsFromEvidence(fixture.sourceEvidence);
  const freeText = freeTextCommercialTermsFromFixture(fixture);
  return {
    quantity: structured.quantity ?? freeText.quantity ?? null,
    unitPrice: structured.unitPrice ?? freeText.unitPrice ?? null,
    extendedPrice: structured.extendedPrice ?? freeText.extendedPrice ?? null,
    leadTime: structured.leadTime ?? null,
    alternate: structured.alternate ?? null,
    notes: structured.notes ?? null,
  };
}

function structuredCommercialTermsFromEvidence(
  evidence: EvidenceItem[]
): Partial<BidCommercialTerms> {
  const sequence = priceSequenceCommercialTermsFromEvidence(evidence);
  const quantity = parseBidQuantity(
    pickEvidenceValue(evidence, (field) => isQuantityField(field))
  );
  const unitPrice = pickEvidenceValue(evidence, (field) => isNetUnitPriceField(field), {
    requireMoney: true,
  }) ??
    pickEvidenceValue(evidence, (field) => isUnitPriceField(field), { requireMoney: true });
  const extendedPrice = pickEvidenceValue(evidence, (field) => isExtendedPriceField(field), {
    requireMoney: true,
  });
  const leadTime = pickEvidenceValue(evidence, (field) => isLeadTimeField(field));
  const alternate = pickEvidenceValue(evidence, (field) => isAlternateField(field));
  const notes = pickEvidenceValue(evidence, (field) => isNotesField(field));
  const discount = pickEvidenceValue(evidence, (field) => isDiscountField(field));

  return {
    quantity: quantity ?? null,
    unitPrice: unitPrice ?? sequence.unitPrice ?? null,
    extendedPrice: extendedPrice ?? sequence.extendedPrice ?? null,
    leadTime,
    alternate,
    notes: notes ?? (discount ? `Discount ${discount}` : null),
  };
}

function pickEvidenceValue(
  evidence: EvidenceItem[],
  predicate: (normalizedField: string) => boolean,
  options: { requireMoney?: boolean } = {}
): string | null {
  for (const item of evidence) {
    const field = normalizeCommercialFieldName(item.fieldName);
    if (!predicate(field)) continue;
    const value = evidenceDisplayValue(item);
    if (!value || !isUsefulCommercialValue(value)) continue;
    if (options.requireMoney && !hasBidMoneyValue(value)) continue;
    return value;
  }
  return null;
}

function evidenceDisplayValue(item: EvidenceItem): string | null {
  const direct = item.value?.trim();
  if (direct) return direct;
  const field = item.fieldName.trim();
  const raw = item.rawText.trim();
  if (!raw) return null;
  const prefix = `${field}:`;
  if (raw.toLowerCase().startsWith(prefix.toLowerCase())) {
    return raw.slice(prefix.length).trim() || null;
  }
  return raw;
}

function normalizeCommercialFieldName(field: string): string {
  return field
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[.:]+$/g, "")
    .replace(/\s+/g, " ");
}

function isQuantityField(field: string): boolean {
  return /^(qty|quantity|count|fixture quantity|order quantity)$/.test(field);
}

function isNetUnitPriceField(field: string): boolean {
  return (
    /\bnet\b/.test(field) &&
    (/\b(price|cost|rate)\b/.test(field) || /\bunit\b/.test(field))
  );
}

function isUnitPriceField(field: string): boolean {
  return (
    field === "bidunitprice" ||
    field === "bid unit price" ||
    /^(unit|each|ea)\s*(price|cost|rate)?\b/.test(field) ||
    /^price\s*(each|ea|per unit)\b/.test(field) ||
    /^unit price excl\b/.test(field)
  );
}

function isExtendedPriceField(field: string): boolean {
  return (
    field === "bidextendedprice" ||
    field === "bid extended price" ||
    /\bextended\b.*\b(price|cost|amount|total)\b/.test(field) ||
    /^ext\.?\s*(price|cost|amount)\b/.test(field) ||
    /^line\s*(amount|total|price|cost)\b/.test(field) ||
    /^total\s*(price|cost|amount)?\b/.test(field) ||
    /^amount\s*(excl|incl|net|total)?\b/.test(field)
  );
}

function isLeadTimeField(field: string): boolean {
  return /^(lead|lead time|delivery|delivery time|ship|shipping|availability)/.test(field);
}

function isAlternateField(field: string): boolean {
  return /^(alternate|alt|substitution|substitute|basis of design|bod)\b/.test(field);
}

function isNotesField(field: string): boolean {
  return /^(notes|note|scope|clarification|exclusion|comment|comments)\b/.test(field);
}

function isDiscountField(field: string): boolean {
  return /\bdiscount\b/.test(field);
}

function isUsefulCommercialValue(value: string): boolean {
  return value.trim().length > 0 && !/^[-–—]$/.test(value.trim());
}

function priceSequenceCommercialTermsFromEvidence(
  evidence: EvidenceItem[]
): Pick<Partial<BidCommercialTerms>, "unitPrice" | "extendedPrice"> {
  const tokens: Array<{ raw: string; field: string; index: number }> = [];
  evidence.forEach((item, index) => {
    const value = evidenceDisplayValue(item);
    if (!value) return;
    const money = moneyTokensFromText(value);
    if (money.length === 0) return;
    tokens.push(...money.map((token) => ({ raw: token.raw, field: item.fieldName, index })));
  });

  if (tokens.length === 0) return {};
  const nonDiscount = tokens.filter((token) => !isDiscountField(normalizeCommercialFieldName(token.field)));
  const usable = nonDiscount.length > 0 ? nonDiscount : tokens;
  const unitPrice =
    usable.length >= 2
      ? usable.at(-2)?.raw ?? null
      : isUnitPriceField(normalizeCommercialFieldName(usable[0]!.field))
        ? usable[0]!.raw
        : null;
  const extendedPrice =
    usable.length >= 2
      ? usable.at(-1)?.raw ?? null
      : isExtendedPriceField(normalizeCommercialFieldName(usable[0]!.field))
        ? usable[0]!.raw
        : null;

  return {
    unitPrice,
    extendedPrice,
  };
}

function freeTextCommercialTermsFromFixture(fixture: FixtureSeed): Partial<BidCommercialTerms> {
  const texts = [
    fixture.description,
    ...fixture.sourceEvidence.map((item) => item.rawText),
  ]
    .map((text) => text?.trim())
    .filter((text): text is string => Boolean(text));
  const seen = new Set<string>();

  for (const text of texts) {
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const money = moneyTokensFromText(text);
    if (money.length < 2) continue;

    const extendedPrice = money.at(-1)?.raw ?? null;
    const unitPrice = (money.length >= 3 ? money.at(-2) : money.at(0))?.raw ?? null;
    const quantity = money.length >= 4 ? parseQuantityBefore(text, money[0]!.index) : null;
    return {
      quantity,
      unitPrice,
      extendedPrice,
    };
  }

  return {};
}

function moneyTokensFromText(text: string): Array<{ raw: string; index: number }> {
  const tokens: Array<{ raw: string; index: number }> = [];
  const pattern = /(?:[$£€]\s*)?-?\d{1,3}(?:,\d{3})+(?:\.\d{2})?|(?:[$£€]\s*)?-?\d+\.\d{2}\b/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const raw = match[0]!.trim();
    if (/^\d+\.\d{2}$/.test(raw) && Number.parseFloat(raw) < 1) continue;
    tokens.push({ raw, index: match.index });
  }
  return tokens;
}

function moneyNumber(value: string | null): number | null {
  if (!value) return null;
  const token = moneyTokensFromText(value).at(-1)?.raw ?? null;
  const raw = token ?? value;
  const number = Number.parseFloat(raw.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(number) ? number : null;
}

function formatBidMoney(amount: number, sample: string | null): string {
  const symbol = bidMoneySymbol(sample);
  const formatted = amount.toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return symbol ? `${symbol} ${formatted}` : formatted;
}

function bidMoneySymbol(sample: string | null): string | null {
  if (!sample) return null;
  if (sample.includes("\u00a3")) return "\u00a3";
  if (sample.includes("\u20ac")) return "\u20ac";
  if (sample.includes("Â£")) return "Â£";
  if (sample.includes("£")) return "£";
  if (sample.includes("$")) return "$";
  if (sample.includes("â‚¬")) return "â‚¬";
  if (sample.includes("€")) return "€";
  return null;
}

function hasBidMoneyValue(value: string): boolean {
  return moneyTokensFromText(value).length > 0;
}

function parseQuantityBefore(text: string, endIndex: number): number | null {
  const before = text.slice(0, endIndex).trim();
  const matches = [...before.matchAll(/\b(\d{1,5})\b/g)];
  for (const match of matches.reverse()) {
    const quantity = Number.parseInt(match[1]!, 10);
    if (Number.isFinite(quantity) && quantity > 0 && quantity <= 100000) return quantity;
  }
  return null;
}

function parseBidQuantity(value: string | null): number | null {
  if (!value) return null;
  const match = value.match(/\b\d{1,5}\b/);
  if (!match) return null;
  const quantity = Number.parseInt(match[0], 10);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : null;
}

export function inferBidVendorName(
  document: IntakeDocument,
  fixtures: FixtureSeed[]
): string | null {
  const explicitEvidenceName = inferBidVendorNameFromFixtureEvidence(fixtures);
  if (explicitEvidenceName) return explicitEvidenceName;

  const manufacturerCounts = new Map<string, number>();
  for (const fixture of fixtures) {
    const manufacturer =
      fixture.manufacturerNormalized?.trim() || fixture.manufacturerRaw?.trim();
    if (!manufacturer) continue;
    const cleanManufacturer = cleanBidderName(manufacturer);
    if (!cleanManufacturer || !isLikelyBidderName(cleanManufacturer)) continue;
    manufacturerCounts.set(
      cleanManufacturer,
      (manufacturerCounts.get(cleanManufacturer) ?? 0) + 1
    );
  }
  const [topManufacturer] = [...manufacturerCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (topManufacturer) return topManufacturer;

  const filenameName = inferBidVendorNameFromFilename(document.filename);
  if (filenameName) return filenameName;

  return null;
}

function isGenericBidVendorName(value: string): boolean {
  const normalized = value.trim();
  return (
    /^(limitations|protocol|model|type|description|quantity|price|amount|total)$/i.test(
      normalized
    ) || !isLikelyBidderName(normalized)
  );
}

function pickBidVendorName(input: {
  document: IntakeDocument;
  explicitEvidenceVendorName: string | null;
  inferredVendorName: string | null;
  linkedVendorName: string | null;
}): string | null {
  if (!input.linkedVendorName) return input.inferredVendorName;
  if (
    isGenericBidVendorName(input.linkedVendorName) ||
    isGeneratedBidVendorName(input.linkedVendorName, input.document)
  ) {
    return input.inferredVendorName;
  }

  if (
    input.explicitEvidenceVendorName &&
    comparableBidderName(input.explicitEvidenceVendorName) !==
      comparableBidderName(input.linkedVendorName)
  ) {
    return input.explicitEvidenceVendorName;
  }

  return input.linkedVendorName;
}

function inferBidVendorNameFromFixtureEvidence(fixtures: FixtureSeed[]): string | null {
  for (const fixture of fixtures) {
    for (const contact of fixture.contacts) {
      const contactName =
        contact.company ||
        contact.vendor ||
        contact.supplier ||
        contact.manufacturer ||
        contact.name;
      const cleanContact = cleanBidderName(contactName);
      if (cleanContact && isLikelyBidderName(cleanContact)) return cleanContact;
    }

    for (const evidence of fixture.sourceEvidence) {
      const fromText = inferBidVendorNameFromText(evidence.rawText);
      if (fromText) return fromText;
    }
  }
  return null;
}

function inferBidVendorNameFromText(value: string | null | undefined): string | null {
  if (!value) return null;
  const patterns = [
    /\b(?:bidder|vendor|supplier|quoted by|prepared by|submitted by)\s*[:\-]?\s*([^\n\r]+)/i,
    /\b(?:quote|quotation|proposal|bid)\s+(?:from|by)\s+([^\n\r]+)/i,
    /\bcompany(?:\s+name)?\s*[:\-]\s*([^\n\r]+)/i,
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern);
    const candidate = cleanBidderName(match?.[1]);
    if (candidate && isLikelyBidderName(candidate)) return candidate;
  }
  return null;
}

function inferBidVendorNameFromFilename(filename: string): string | null {
  const pathParts = filename.split(/[\\/]+/).filter(Boolean);
  for (const part of pathParts.slice(0, -1)) {
    const candidate = cleanBidderName(part);
    if (candidate && isLikelyBidderName(candidate)) return candidate;
  }

  const stem = stripFileExtension(pathParts.at(-1) ?? filename);
  const referenceMatch = stem.match(
    /\bref(?:erence)?\s+[A-Z]{0,4}\d+[A-Z0-9._-]*\s+(.+)$/i
  );
  const referenceCandidate = cleanBidderName(referenceMatch?.[1]);
  if (referenceCandidate && isLikelyBidderName(referenceCandidate)) {
    return referenceCandidate;
  }

  const cleanStem = cleanBidderName(stem);
  if (cleanStem && isLikelyBidderName(cleanStem)) return cleanStem;
  return null;
}

function isGeneratedBidVendorName(value: string, document: IntakeDocument): boolean {
  const comparable = comparableBidderName(value);
  if (!comparable) return false;
  return comparable === comparableBidderName(legacyBidVendorFilenameFallback(document.filename));
}

function legacyBidVendorFilenameFallback(filename: string): string {
  return filename
    .replace(/\.[a-z0-9]{1,8}$/i, "")
    .replace(/\b(quote|quotation|proposal|bid)\b/gi, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function cleanBidderName(value: string | null | undefined): string | null {
  const cleaned = stripFileExtension(value ?? "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.;:()[\]{}'"]+|[\s,.;:()[\]{}'"]+$/g, "")
    .replace(/\b(?:quote|quotation|proposal|bid|package|pdf)\b$/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || null;
}

function stripFileExtension(value: string): string {
  return value.replace(/\.[a-z0-9]{1,8}$/i, "");
}

function comparableBidderName(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isLikelyBidderName(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 2 || trimmed.length > 80) return false;
  if (!/[a-z]/i.test(trimmed)) return false;
  if (/\bref(?:erence)?\s+[a-z]{0,4}\d/i.test(trimmed)) return false;
  if (/^(?:q|quote|so|po)?\d{4,}[a-z0-9._-]*$/i.test(trimmed)) return false;

  const letters = (trimmed.match(/[a-z]/gi) ?? []).length;
  const digits = (trimmed.match(/\d/g) ?? []).length;
  if (digits > letters) return false;

  const words = trimmed.match(/[a-z][a-z&'.]*/gi) ?? [];
  if (words.length > 6) return false;
  if (words.length > 0 && words.every((word) => GENERIC_BIDDER_NAME_WORDS.has(word.toLowerCase()))) {
    return false;
  }
  return true;
}

function addSpecModelIndexEntry(
  index: SpecModelIndex,
  model: string,
  fixture: FixtureSeed
): void {
  const matches = index.get(model) ?? [];
  if (!matches.some((match) => match.fixtureId === fixture.fixtureId)) {
    matches.push(fixture);
  }
  index.set(model, matches);
}

function matchBidFixtureToSpecFixture(input: {
  bidFixture: FixtureSeed;
  bidOemResult: ResolvedFixture | null;
  specByNormalizedTag: Map<string, FixtureSeed>;
  specByFixtureId: Map<string, FixtureSeed>;
  specByNormalizedModel: SpecModelIndex;
  manualLink?: BidFixtureLinkRecord;
}): BidFixtureSpecMatch {
  if (input.manualLink) {
    return {
      fixture: input.manualLink.specFixtureId
        ? input.specByFixtureId.get(input.manualLink.specFixtureId) ?? null
        : null,
      kind: input.manualLink.specFixtureId ? "manual" : "unmatched",
    };
  }

  const normalizedBidTags = [
    ...fixtureTagCandidates(input.bidFixture.tag),
    ...fixtureTextTagCandidates(input.bidFixture),
  ];

  for (const normalizedBidTag of normalizedBidTags) {
    const exact = input.specByNormalizedTag.get(normalizedBidTag);
    if (exact) {
      return {
        fixture: exact,
        kind:
          input.bidFixture.tag?.trim() === exact.tag?.trim()
            ? "exact_tag"
            : "normalized_tag",
      };
    }
  }

  for (const normalizedModel of fixtureModelCandidates(input.bidFixture, input.bidOemResult)) {
    const modelMatches = input.specByNormalizedModel.get(normalizedModel) ?? [];
    if (modelMatches.length === 1) {
      return {
        fixture: modelMatches[0]!,
        kind: "model_number",
      };
    }
  }

  return { fixture: null, kind: "unmatched" };
}

function bidParentTagChildSpecMatches(input: {
  bidFixture: FixtureSeed;
  bidOemResult: ResolvedFixture | null;
  specFixtures: FixtureSeed[];
  specOemByFixtureId: Map<string, ResolvedFixture>;
}): BidFixtureSpecMatch[] {
  const normalizedBidTags = [
    ...fixtureTagCandidates(input.bidFixture.tag),
    ...fixtureTextTagCandidates(input.bidFixture),
  ];

  for (const normalizedBidTag of normalizedBidTags) {
    if (!canFanOutParentFixtureTag(normalizedBidTag)) continue;

    const childMatches = input.specFixtures.filter((fixture) =>
      isChildFixtureTagOfParent(fixture.tag, normalizedBidTag)
    );
    if (childMatches.length === 0) continue;

    const bidModels = new Set(fixtureModelCandidates(input.bidFixture, input.bidOemResult));
    if (bidModels.size > 0) {
      const modelMatches = childMatches.filter((fixture) =>
        fixtureHasModelCandidate(
          fixture,
          input.specOemByFixtureId.get(fixture.fixtureId) ?? null,
          bidModels
        )
      );
      if (modelMatches.length > 0) return tagMatchResults(modelMatches);
    }

    if (childMatches.length === 1 || childFixturesShareModel(childMatches, input.specOemByFixtureId)) {
      return tagMatchResults(childMatches);
    }
  }

  return [];
}

function canFanOutParentFixtureTag(normalizedTag: string): boolean {
  return /[A-Z]\d$/i.test(normalizedTag);
}

function isChildFixtureTagOfParent(tag: string | null | undefined, normalizedParentTag: string): boolean {
  const normalizedTag = normalizeFixtureTag(tag);
  if (!normalizedTag?.startsWith(normalizedParentTag)) return false;
  const suffix = normalizedTag.slice(normalizedParentTag.length);
  return /^[A-Z]+$/i.test(suffix);
}

function fixtureHasModelCandidate(
  fixture: FixtureSeed,
  oem: ResolvedFixture | null,
  candidates: Set<string>
): boolean {
  return fixtureModelCandidates(fixture, oem).some((model) => candidates.has(model));
}

function childFixturesShareModel(
  fixtures: FixtureSeed[],
  specOemByFixtureId: Map<string, ResolvedFixture>
): boolean {
  const models = fixtures.map((fixture) =>
    fixtureModelCandidates(fixture, specOemByFixtureId.get(fixture.fixtureId) ?? null)[0] ?? null
  );
  return models.every(Boolean) && new Set(models).size === 1;
}

function tagMatchResults(fixtures: FixtureSeed[]): BidFixtureSpecMatch[] {
  return fixtures.map((fixture) => ({
    fixture,
    kind: "normalized_tag",
  }));
}

function fixtureTagCandidates(tag: string | null | undefined): string[] {
  const candidates = new Set<string>();
  const normalized = normalizeFixtureTag(tag);
  if (normalized) candidates.add(normalized);

  const raw = tag?.trim();
  if (raw) {
    const prefixed = raw.match(
      /\b(?:TYPE|FIXTURE|TAG|ITEM|LINE)\s*[:#.-]?\s*([A-Z]{1,4}\s*[-.]?\s*\d+[A-Z]?)\b/i
    )?.[1];
    const normalizedPrefixed = normalizeFixtureTag(prefixed);
    if (normalizedPrefixed) candidates.add(normalizedPrefixed);

    const trailing = raw.match(/\b([A-Z]{1,4}\s*[-.]?\s*\d+[A-Z]?)\b\s*$/i)?.[1];
    const normalizedTrailing = normalizeFixtureTag(trailing);
    if (normalizedTrailing) candidates.add(normalizedTrailing);
  }

  return [...candidates];
}

function fixtureTextTagCandidates(fixture: FixtureSeed): string[] {
  const text = [
    fixture.modelNumberRaw,
    fixture.modelNumberCleanGuess,
    fixture.description,
    ...fixture.sourceEvidence.flatMap((item) => [
      item.value,
      item.rawText,
    ]),
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" ");
  const matches = text.matchAll(
    /\b(?:TYPE|FIXTURE|TAG|ITEM|LINE)\s*[:#.-]?\s*([A-Z]{1,4}\s*[-.]?\s*\d+[A-Z]?)\b/gi
  );
  return [...new Set([...matches].flatMap((match) => fixtureTagCandidates(match[1])))];
}

function fixtureModelCandidates(
  fixture: FixtureSeed,
  oem: ResolvedFixture | null
): string[] {
  const candidates = new Set<string>();
  const attrs = fixture.technicalAttributes as Record<string, unknown>;

  for (const value of [
    fixture.modelNumberRaw,
    fixture.modelNumberCleanGuess,
    displayModelNumber(oem),
    oem?.modelNumberRaw,
    oem?.finalModelNumber,
    oem?.configuratorMirror?.assembledModelNumber,
    oem?.configuratorMirror?.modelNumberRaw,
  ]) {
    const normalized = normalizeFixtureModel(value);
    if (normalized) candidates.add(normalized);
  }

  for (const [field, value] of Object.entries(attrs)) {
    if (!isModelLikeAttributeField(field)) continue;
    const normalized = normalizeFixtureModel(
      typeof value === "string" ? value : String(value ?? "")
    );
    if (normalized) candidates.add(normalized);
  }

  for (const item of fixture.sourceEvidence) {
    if (!isModelLikeAttributeField(item.fieldName)) continue;
    for (const value of [item.value, item.rawText]) {
      const normalized = normalizeFixtureModel(value);
      if (normalized) candidates.add(normalized);
    }
  }

  return [...candidates];
}

function isModelLikeAttributeField(field: string): boolean {
  const normalized = field.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return /^(model|modelnumber|modelnumberraw|modelnumbercleanguess|catalog|catalognumber|catno|orderno|ordercode|productcode|luminairecode)$/.test(
    normalized
  );
}

function normalizeFixtureModel(value: string | null | undefined): string | null {
  const normalized = value
    ?.replace(/__[^_\s]+(?:_[^_\s]+)*_UNKNOWN__/g, "")
    .replace(/\b(?:no\s+model|unknown|tbd|tbc|n\/?a)\b/gi, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");

  if (!normalized || normalized.length < 5) return null;
  if (!/[A-Z]/.test(normalized) || !/\d/.test(normalized)) return null;
  if (/^(MODEL|CATALOG|TYPE|QUOTE|PRICE|TOTAL|AMOUNT|DESCRIPTION)$/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function normalizeFixtureTag(tag: string | null | undefined): string | null {
  const normalized = tag
    ?.trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");
  return normalized || null;
}
