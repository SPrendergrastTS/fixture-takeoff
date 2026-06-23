import { saveUploadedFile } from "@/lib/services/stored-file.service";
import {
  allowedDomainsForBrand,
  coerceManufacturerSearchDocumentUrls,
  discoverSpecSheetPdfUrlFromHtml,
  deriveOfficialDomainFromSearchUrls,
  downloadImageBytes,
  evaluateCatalogOnManufacturerDocument,
  extensionForImageMime,
  extractOgImageFromHtml,
  extractPageTitleFromHtml,
  fetchDocumentWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  isLikelySpecDocumentUrl,
  isManufacturerConfiguratorUrl,
  isResellerHostname,
  isExactCatalogOnManufacturerDocument,
  modelFamilyFromSchedule,
  modelSearchTokens,
  pageSnippetForModel,
  productFamilyNameFromPageTitle,
  normalizeManufacturerCatalogUrl,
  oemProductUrlPlausible,
  safeHttpsUrl,
  type CatalogMatchEvaluation,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  applyManufacturerModelResolution,
  resolveManufacturerModelFromDocument,
} from "@/lib/services/fixtureManufacturerModelResolution.service";
import {
  extractFilledFieldsFromManufacturerHtml,
  extractSpecsFromManufacturerSpecText,
  mergeSearchWithOfficialSite,
} from "@/lib/services/openAiFixtureManufacturerEnrich.service";
import { extractTextFromPdfBytes } from "@/lib/services/fixtureSchedulePdf.service";
import {
  assessModelConfiguration,
  isModelConfigurationComplete,
  isNonOrderingSpecPdfText,
} from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import { captureSpecOrderingGuideProofs } from "@/lib/services/fixtureManufacturerSpecGuideProof.service";
import { rethrowIfKeyVaultSecretError } from "@/lib/services/keyVault.service";
import type { OfficialManufacturerSite } from "@/schemas/fixtureManufacturerEnrichment";
import {
  hasFilledFieldValues,
  listScheduleExtraFieldGaps,
  listScheduleSpecGapsAfterFill,
  mergeFilledExtraFields,
  mergeFilledFields,
  mergeOemAdditionalFields,
  type ScheduleGapFieldKey,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import type { OpenAiFixtureManufacturerSearch } from "@/schemas/fixtureManufacturerEnrichment";
import {
  MANUFACTURER_ENRICH_MIN_CONFIDENCE,
  clampManufacturerEnrichmentNotes,
  fixtureManufacturerEnrichmentSchema,
  type FixtureManufacturerEnrichment,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  buildManufacturerVerificationIssues,
  sanitizeVerificationIssues,
  type ProofCaptureOutcome,
} from "@/lib/services/fixtureManufacturerVerificationIssues";
import {
  pruneScheduleRedundantUnknownItems,
  pruneUnknownConfigurationItems,
  shouldFlagCatalogGapForReview,
  unknownConfigurationIssueLines,
} from "@/lib/services/fixtureManufacturerUnknownConfigIssues";
import {
  applyFinalizedOrderCodeFromGuide,
} from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import {
  complementManufacturerUrls,
  manufacturerProofSnapshot,
  mergePriorManufacturerEnrichment,
  resolveManufacturerVerificationStatus,
  restoreSpecUrlsFromProof,
  stripUnverifiedOemUrls,
} from "@/lib/services/fixtureManufacturerCompletion.service";
import { snapshotLineForProofCapture } from "@/lib/services/fixtureManufacturerCatalogGrounding.service";
import {
  isHeadlessOemDiscovery,
  isUserProvidedManufacturerEnrichment,
  shouldPersistOemUrls,
  HEADLESS_OEM_DISCOVERY_NOTE,
} from "@/lib/services/fixtureManufacturerHeadlessDiscovery";
import {
  isHeadlessRescueEnabled,
  readManufacturerUrlHeadless,
  readSpecPdfViaProductPageHeadless,
} from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";
import type { FixtureManufacturerFilledFields } from "@/schemas/fixtureManufacturerEnrichment";

function blankManufacturerFilledFields(): FixtureManufacturerFilledFields {
  return {
    productName: null,
    description: null,
    catalogNumber: null,
    model: null,
    lampType: null,
    wattage: null,
    load: null,
    wattsPerFoot: null,
    voltage: null,
    mounting: null,
    dimming: null,
    colorTemp: null,
    lumens: null,
    driver: null,
  };
}

/** Web search guesses are not proof — only trust fields when a spec PDF is in hand. */
function trustSearchFilledFields(merged: OpenAiFixtureManufacturerSearch): boolean {
  if (isUserProvidedManufacturerEnrichment(merged.notes)) return true;
  if (isHeadlessOemDiscovery({ notes: merged.notes })) return true;
  return Boolean(normalizeManufacturerCatalogUrl(merged.specSheetUrl));
}

function applyProductNameFromPageTitle(
  line: Pick<FixtureScheduleLineDraft, "manufacturer" | "productName">,
  base: FixtureManufacturerEnrichment,
  title: string | null
): void {
  if (scheduleProductName(line)) return;
  const fromTitle = productFamilyNameFromPageTitle(title, line.manufacturer);
  if (!fromTitle) return;
  base.filledFields = mergeFilledFields(base.filledFields, { productName: fromTitle });
  base.notes = [base.notes, `Product name from OEM page title: ${fromTitle}`]
    .filter(Boolean)
    .join(" — ");
}

function urlOnOfficialDomain(
  url: string | null,
  allowedDomains: readonly string[]
): boolean {
  if (!url || allowedDomains.length === 0) return false;
  const host = hostnameFromUrl(url);
  if (!host) return false;
  return isAllowedManufacturerHost(host, allowedDomains);
}

function stripBrokenManufacturerUrl(
  base: FixtureManufacturerEnrichment,
  url: string,
  reason: string
): void {
  const safe = safeHttpsUrl(url);
  if (!safe) return;
  if (base.productPageUrl === safe) base.productPageUrl = null;
  if (base.specSheetUrl === safe) base.specSheetUrl = null;
  if (base.primaryDocumentUrl === safe) base.primaryDocumentUrl = null;
  if (base.proofPageUrl === safe) base.proofPageUrl = null;
  const issue = reason.slice(0, 240);
  base.verificationIssues = [...(base.verificationIssues ?? []), issue].slice(0, 8);
  base.modelMatchOnPage = false;
}

/** Spec sheet first (best proof), then product page. */
export function proofCaptureTargetUrls(
  specSheetUrl: string | null | undefined,
  productPageUrl: string | null | undefined
): string[] {
  const out: string[] = [];
  const spec = specSheetUrl?.trim() || null;
  const product = productPageUrl?.trim() || null;
  if (spec) out.push(spec);
  if (product && product !== spec) out.push(product);
  return out;
}

type ProofCaptureAttempt = {
  ok: boolean;
  outcome: ProofCaptureOutcome;
  capturedHtml: string;
  pageUrlForOg: string | null;
};

function mayFetchProductImageUrl(
  url: string,
  allowedDomains: readonly string[],
  productPageUrl: string | null | undefined
): boolean {
  if (urlOnOfficialDomain(url, allowedDomains)) return true;
  const productPage = safeHttpsUrl(productPageUrl);
  if (!productPage || !urlOnOfficialDomain(productPage, allowedDomains)) return false;
  return true;
}

async function storeProductImageIfMissing(params: {
  line: Pick<
    FixtureScheduleLineDraft,
    "tag" | "scheduleImageStoredFileId" | "scheduleImageStoredFileIds"
  >;
  base: FixtureManufacturerEnrichment;
  allowedDomains: readonly string[];
  candidateUrls: Array<string | null | undefined>;
}): Promise<void> {
  const { line, base, allowedDomains } = params;
  if (base.proofImageStoredFileId) return;

  const seen = new Set<string>();
  for (const raw of params.candidateUrls) {
    const url = safeHttpsUrl(raw);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    if (!mayFetchProductImageUrl(url, allowedDomains, base.productPageUrl)) continue;
    const img = await downloadImageBytes(url, { referer: base.productPageUrl });
    if (!img) continue;
    const ext = extensionForImageMime(img.mimeType);
    const imgFile = await saveUploadedFile({
      originalName: `${line.tag}-product.${ext}`,
      bytes: img.bytes,
      mimeType: img.mimeType,
      sizeBytes: img.bytes.length,
    });
    base.proofImageStoredFileId = imgFile.id;
    base.productImageUrl = url;
    return;
  }
}

/** Download product hero image when proof capture did not already store one. */
export async function captureProductImageForEnrichment(params: {
  line: Pick<
    FixtureScheduleLineDraft,
    "tag" | "scheduleImageStoredFileId" | "scheduleImageStoredFileIds"
  >;
  base: FixtureManufacturerEnrichment;
  merged: OpenAiFixtureManufacturerSearch;
  allowedDomains: readonly string[];
  capturedHtml?: string;
  pageUrlForOg?: string | null;
}): Promise<void> {
  const { line, base, merged, allowedDomains, capturedHtml, pageUrlForOg } = params;
  const candidates: Array<string | null | undefined> = [
    merged.productImageUrl,
    base.productImageUrl,
  ];

  if (capturedHtml && pageUrlForOg) {
    const og = extractOgImageFromHtml(capturedHtml, pageUrlForOg);
    if (og) candidates.push(og);
  }

  await storeProductImageIfMissing({ line, base, allowedDomains, candidateUrls: candidates });

  if (base.proofImageStoredFileId || !base.productPageUrl) return;

  const host = hostnameFromUrl(base.productPageUrl);
  if (!host || !isAllowedManufacturerHost(host, allowedDomains)) return;

  try {
    const fetched = await fetchDocumentWithCap(base.productPageUrl);
    if (fetched.kind === "html") {
      const og = extractOgImageFromHtml(fetched.html, fetched.finalUrl);
      await storeProductImageIfMissing({
        line,
        base,
        allowedDomains,
        candidateUrls: [og],
      });
    }
  } catch {
    /* optional image-only fetch */
  }
}

function catalogProofUrls(base: FixtureManufacturerEnrichment): string[] {
  const out: string[] = [];
  for (const url of [
    base.specSheetUrl,
    base.productPageUrl,
    base.primaryDocumentUrl,
    base.proofPageUrl,
  ]) {
    const safe = safeHttpsUrl(url);
    if (safe && !out.includes(safe)) out.push(safe);
  }
  return out;
}

function applyCatalogMatchEvaluation(
  base: FixtureManufacturerEnrichment,
  model: string,
  evaluation: CatalogMatchEvaluation,
  hasSpecSheet: boolean
): void {
  if (!model.trim()) return;

  if (!evaluation.acceptForEnrichment) {
    const urls = catalogProofUrls(base);
    if (isExactCatalogOnManufacturerDocument(model, ...urls)) {
      base.modelMatchOnPage = true;
      base.confidence = Math.max(base.confidence, hasSpecSheet ? 0.78 : 0.72);
      return;
    }
    const urlHay = urls.join(" ").toLowerCase();
    const tokenHit = modelSearchTokens(model).some((token) => {
      const slug = token.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      return slug.length >= 3 && urlHay.includes(slug);
    });
    if (tokenHit && urls.length > 0) {
      base.modelMatchOnPage = true;
      base.confidence = Math.max(base.confidence, 0.72);
      return;
    }

    if (
      hasSpecSheet &&
      modelFamilyFromSchedule(model) &&
      hasFilledFieldValues(base.filledFields, base.filledExtraFields, base.oemAdditionalFields)
    ) {
      base.modelMatchOnPage = true;
      base.confidence = Math.max(base.confidence, MANUFACTURER_ENRICH_MIN_CONFIDENCE);
      base.notes = [
        base.notes,
        "Configurable fixture — specs taken from OEM spec sheet; full order code is built from the ordering guide.",
      ]
        .filter(Boolean)
        .join(" — ");
      return;
    }

    base.modelMatchOnPage = false;
    base.filledFields = {};
    base.filledExtraFields = {};
    base.oemAdditionalFields = {};
    base.confidence = Math.min(base.confidence, 0.5);
    base.notes = [
      base.notes,
      `Schedule model "${model}" was not found on the manufacturer spec or product page — specs were not applied. The schedule code may be wrong, discontinued, or missing from the OEM site.`,
    ]
      .filter(Boolean)
      .join(" — ");
    return;
  }

  base.modelMatchOnPage = true;

  if (evaluation.oemCandidate?.trim()) {
    base.resolvedModel = evaluation.oemCandidate.trim();
  }

  if (evaluation.tier === "near" || evaluation.tier === "configurable") {
    const gapItems = evaluation.gapTokens
      .filter((token) => shouldFlagCatalogGapForReview(token, model, evaluation.tier))
      .map((token) =>
        token.startsWith("Catalog segment") ||
        token.startsWith("Schedule vs OEM") ||
        token.startsWith("Spec sheet")
          ? token
          : evaluation.tier === "configurable"
            ? `Spec sheet ordering guide — confirm: ${token}`
            : `Catalog segment unconfirmed: ${token}`
      );
    if (gapItems.length > 0) {
      base.unknownConfigurationItems = [
        ...(base.unknownConfigurationItems ?? []),
        ...gapItems,
      ].slice(0, 12);
    }
    base.confidence = Math.max(
      base.confidence,
      hasSpecSheet ? MANUFACTURER_ENRICH_MIN_CONFIDENCE : 0.78
    );
    base.notes = [
      base.notes,
      evaluation.tier === "configurable"
        ? gapItems.length > 0
          ? `Configurable order code — catalog # is assembled from the OEM spec sheet ordering guide; ${gapItems.length} segment(s) need human confirmation (see flagged items).`
          : "Configurable order code verified from OEM spec sheet ordering guide."
        : gapItems.length > 0
          ? `OEM spec likely matches this fixture — ${gapItems.length} catalog segment(s) could not be confirmed on the document (minor gap; review flagged items).`
          : "Schedule model # closely matches OEM catalog on the manufacturer document (minor formatting difference).",
    ]
      .filter(Boolean)
      .join(" — ");
  }
}

function evaluateCatalogMatch(
  model: string,
  base: FixtureManufacturerEnrichment,
  ...textSources: Array<string | null | undefined>
): CatalogMatchEvaluation {
  return evaluateCatalogOnManufacturerDocument(model, catalogProofUrls(base), ...textSources);
}

function isLikelyDirectSpecPdfUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.includes("/getasset/") || /\.pdf(?:\?|#|$)/i.test(lower);
}

async function attemptProofCapture(params: {
  url: string;
  line: Pick<
    FixtureScheduleLineDraft,
    ScheduleGapFieldKey | "tag" | "manufacturer" | "model" | "catalogNumber" | "extraFields"
  >;
  model: string;
  merged: OpenAiFixtureManufacturerSearch;
  allowedDomains: readonly string[];
  base: FixtureManufacturerEnrichment;
  scheduleExtraFieldKeys: readonly string[];
}): Promise<ProofCaptureAttempt> {
  const { url, line, model, merged, allowedDomains, base, scheduleExtraFieldKeys } = params;

  // Host check first for HTML; PDFs from any allowed-or-host-checked domain
  // are still fetched (manufacturers commonly host spec PDFs on subdomains
  // like static.brand.com or assets.brand.com that may not pass strict host
  // allowlist but DO match the registrable-domain check).
  const host = hostnameFromUrl(url);

  // Fetch ONCE and let the response (content-type + magic bytes) decide
  // whether to treat as PDF or HTML. This handles spec sheets at
  // extensionless paths like /attachment/datasheet/<sku> that serve
  // application/pdf.
  let fetched = await fetchDocumentWithCap(url);

  if (
    (fetched.kind === "blocked" ||
      (fetched.kind === "error" && /403|forbidden|blocked/i.test(fetched.reason))) &&
    isHeadlessRescueEnabled()
  ) {
    const blockedLabel =
      fetched.kind === "blocked" ? fetched.provider : fetched.reason;
    const productPage =
      base.productPageUrl?.trim() || merged.productPageUrl?.trim() || null;
    const headless =
      isLikelyDirectSpecPdfUrl(url) && productPage
        ? await readSpecPdfViaProductPageHeadless({
            productPageUrl: productPage,
            specSheetUrl: url,
            allowedDomains,
          })
        : await readManufacturerUrlHeadless({ url, allowedDomains });

    if (headless.kind === "html") {
      base.notes = [
        base.notes,
        HEADLESS_OEM_DISCOVERY_NOTE,
        `Server fetch blocked (${blockedLabel}); read product page via headless browser.`,
      ]
        .filter(Boolean)
        .join(" — ");
      fetched = { kind: "html", html: headless.html, finalUrl: headless.finalUrl };
    } else if (headless.kind === "pdf") {
      base.notes = [
        base.notes,
        HEADLESS_OEM_DISCOVERY_NOTE,
        `Server fetch blocked (${blockedLabel}); downloaded spec PDF via headless browser.`,
      ]
        .filter(Boolean)
        .join(" — ");
      fetched = { kind: "pdf", bytes: headless.bytes, finalUrl: headless.finalUrl };
    }
  }

  if (fetched.kind === "error") {
    const is404 =
      fetched.reason.includes("404") || fetched.reason.toLowerCase().includes("not found");
    if (is404) {
      stripBrokenManufacturerUrl(
        base,
        url,
        `Manufacturer URL returned 404 — removed broken link: ${url.slice(0, 120)}`
      );
    }
    return { ok: false, outcome: "failed", capturedHtml: "", pageUrlForOg: null };
  }

  if (fetched.kind === "blocked") {
    // Don't trash existing data — surface block in notes and skip enrichment
    // for this URL. UI will explain and prompt user to paste spec URL.
    const blockNote = `OEM site blocked automated fetch (${fetched.provider}). Open the page manually and paste the spec sheet URL — agent can't discover it from a challenge page.`;
    base.notes = [base.notes, blockNote].filter(Boolean).join(" — ");
    base.verificationIssues = [
      ...(base.verificationIssues ?? []),
      `Bot-protected site (${fetched.provider}); spec sheet auto-discovery not possible.`,
    ].slice(0, 8);
    return { ok: false, outcome: "blocked", capturedHtml: "", pageUrlForOg: null };
  }

  if (fetched.kind === "pdf") {
    base.proofPageUrl = fetched.finalUrl;
    let specText = "";
    try {
      specText = await extractTextFromPdfBytes(new Uint8Array(fetched.bytes));
    } catch {
      specText = "";
    }

    const rejectedNonSpecPdf =
      !isLikelySpecDocumentUrl(fetched.finalUrl) ||
      isNonOrderingSpecPdfText(specText);

    if (
      !rejectedNonSpecPdf &&
      !base.specSheetUrl &&
      urlOnOfficialDomain(fetched.finalUrl, allowedDomains)
    ) {
      base.specSheetUrl = fetched.finalUrl;
    }

    if (rejectedNonSpecPdf && specText.trim()) {
      if (base.specSheetUrl === fetched.finalUrl) base.specSheetUrl = null;
      if (base.primaryDocumentUrl === fetched.finalUrl) base.primaryDocumentUrl = null;
      base.modelConfigurationCompleteness = 0;
      base.orderingGuideColumns = undefined;
      base.confirmedConfigurationSegments = undefined;
      base.unconfirmedConfigurationSegments = undefined;
      base.verificationIssues = [
        ...(base.verificationIssues ?? []),
        "Linked PDF is not an OEM spec sheet — spectral data or photometric test report. Paste the cut sheet (SPEC_SHEET) from Downloads.",
      ].slice(0, 8);
    } else if (specText.trim()) {
      const canonicalGaps = listScheduleSpecGapsAfterFill(line, base.filledFields);
      const extraGaps = listScheduleExtraFieldGaps(
        line,
        scheduleExtraFieldKeys,
        base.filledExtraFields
      );
      try {
        const fromSpec = await extractSpecsFromManufacturerSpecText(
          line,
          specText,
          canonicalGaps,
          extraGaps,
          { sourceUrl: url, harvestAll: true }
        );
        base.filledFields = mergeFilledFields(base.filledFields, fromSpec.filledFields);
        base.filledExtraFields = mergeFilledExtraFields(
          base.filledExtraFields,
          fromSpec.filledExtraFields
        );
        base.oemAdditionalFields = mergeOemAdditionalFields(
          base.oemAdditionalFields,
          fromSpec.oemAdditionalFields
        );
        if (fromSpec.configurationNotes) {
          base.notes = [base.notes, fromSpec.configurationNotes].filter(Boolean).join(" — ");
        }
      } catch {
        /* optional spec extraction */
      }

      if (model) {
        const catalogEvalForConfig = evaluateCatalogMatch(
          model,
          base,
          specText,
          fetched.finalUrl,
          merged.notes
        );
        const configAssessment = assessModelConfiguration({
          scheduleModel: model,
          specText,
          urls: catalogProofUrls(base),
          filledFields: base.filledFields,
          unknownConfigurationItems: base.unknownConfigurationItems,
          catalogEval: catalogEvalForConfig,
        });
        base.modelConfigurationCompleteness = configAssessment.completeness;
        base.confirmedConfigurationSegments = configAssessment.confirmedSegments.slice(0, 16);
        base.unconfirmedConfigurationSegments = configAssessment.unconfirmedSegments.slice(0, 16);
        if (configAssessment.orderingGuideColumns.length > 0) {
          base.orderingGuideColumns = configAssessment.orderingGuideColumns.slice(0, 20);
        }

        if (configAssessment.reviewSegments.length > 0) {
          const gapItems = configAssessment.reviewSegments.map(
            (token) => `Spec sheet ordering guide — confirm: ${token}`
          );
          base.unknownConfigurationItems = pruneScheduleRedundantUnknownItems(model, [
            ...(base.unknownConfigurationItems ?? []),
            ...gapItems,
          ]).slice(0, 12);
        }

        if (
          configAssessment.completeness >= 0.5 &&
          !isModelConfigurationComplete(configAssessment)
        ) {
          base.modelMatchOnPage = true;
          base.confidence = Math.max(base.confidence, 0.55 + configAssessment.completeness * 0.25);
        }

        try {
          const guideIds = await captureSpecOrderingGuideProofs({
            tag: line.tag,
            pdfBytes: new Uint8Array(fetched.bytes),
            pageNumbers: configAssessment.orderingGuidePageNumbers,
          });
          if (guideIds.length > 0) {
            base.proofGuideImageStoredFileIds = guideIds;
          }
        } catch {
          /* optional guide screenshots */
        }
      }

      const proofText = [
        `URL: ${url}`,
        model ? `Schedule model: ${model}` : "",
        "",
        specText.slice(0, 48_000),
      ]
        .filter(Boolean)
        .join("\n");
      try {
        const pageFile = await saveUploadedFile({
          originalName: `${line.tag}-mfr-spec.txt`,
          bytes: Buffer.from(proofText, "utf8"),
          mimeType: "text/plain",
          sizeBytes: Buffer.byteLength(proofText, "utf8"),
        });
        base.proofPageStoredFileId = pageFile.id;
      } catch {
        /* optional proof artifact */
      }
    }

  if (!base.modelMatchOnPage && model) {
    const evaluation = evaluateCatalogMatch(model, base, specText, fetched.finalUrl, merged.notes);
    applyCatalogMatchEvaluation(base, model, evaluation, true);
  }
    await storeProductImageIfMissing({
      line,
      base,
      allowedDomains,
      candidateUrls: [merged.productImageUrl, base.productImageUrl],
    });
    return {
      ok: true,
      outcome: "ok",
      capturedHtml: specText,
      pageUrlForOg: null,
    };
  }

  // fetched.kind === "html" — apply host allowlist BEFORE keeping the HTML.
  if (!host || !isAllowedManufacturerHost(host, allowedDomains)) {
    return { ok: false, outcome: "skipped_host", capturedHtml: "", pageUrlForOg: null };
  }

  try {
    const html = fetched.html;
    const finalUrl = fetched.finalUrl;
    base.proofPageUrl = finalUrl;
    const canonicalGaps = listScheduleSpecGapsAfterFill(line, base.filledFields);
    const extraGaps = listScheduleExtraFieldGaps(
      line,
      scheduleExtraFieldKeys,
      base.filledExtraFields
    );
    if (canonicalGaps.length > 0 || extraGaps.length > 0 || html.trim().length > 0) {
      try {
        const fromHtml = await extractFilledFieldsFromManufacturerHtml(
          line,
          html,
          canonicalGaps,
          extraGaps,
          { sourceUrl: url }
        );
        base.filledFields = mergeFilledFields(base.filledFields, fromHtml.filledFields);
        base.filledExtraFields = mergeFilledExtraFields(
          base.filledExtraFields,
          fromHtml.filledExtraFields
        );
        base.oemAdditionalFields = mergeOemAdditionalFields(
          base.oemAdditionalFields,
          fromHtml.oemAdditionalFields
        );
        if (fromHtml.configurationNotes) {
          base.notes = [base.notes, fromHtml.configurationNotes].filter(Boolean).join(" — ");
        }
      } catch {
        /* optional gap extraction */
      }
    }
    const title = extractPageTitleFromHtml(html);
    applyProductNameFromPageTitle(line, base, title);
    const snippet = model ? pageSnippetForModel(html, model) : null;
    if (!base.modelMatchOnPage && model) {
      const evaluation = evaluateCatalogMatch(model, base, html, title, snippet, merged.notes);
      applyCatalogMatchEvaluation(base, model, evaluation, false);
    }
    const proofHtml = [
      `URL: ${finalUrl}`,
      title ? `Title: ${title}` : "",
      snippet ? `Snippet: ${snippet}` : "",
      "",
      html.slice(0, 24_000),
    ]
      .filter(Boolean)
      .join("\n");
    const pageFile = await saveUploadedFile({
      originalName: `${line.tag}-mfr-proof.html`,
      bytes: Buffer.from(proofHtml, "utf8"),
      mimeType: "text/html",
      sizeBytes: Buffer.byteLength(proofHtml, "utf8"),
    });
    base.proofPageStoredFileId = pageFile.id;

    const og = extractOgImageFromHtml(html, finalUrl);
    await storeProductImageIfMissing({
      line,
      base,
      allowedDomains,
      candidateUrls: [merged.productImageUrl, base.productImageUrl, og],
    });

    if (!base.specSheetUrl) {
      const discovered = discoverSpecSheetPdfUrlFromHtml(html, finalUrl, allowedDomains);
      if (discovered) {
        base.specSheetUrl = discovered;
        await attemptProofCapture({ ...params, url: discovered });
      }
    }

    return { ok: true, outcome: "ok", capturedHtml: html, pageUrlForOg: finalUrl };
  } catch {
    return { ok: false, outcome: "failed", capturedHtml: "", pageUrlForOg: null };
  }
}

/**
 * Verify manufacturer URLs and capture proof artifacts (page HTML + product image).
 */
export async function captureManufacturerProof(
  line: Pick<
    FixtureScheduleLineDraft,
    | ScheduleGapFieldKey
    | "tag"
    | "manufacturer"
    | "model"
    | "catalogNumber"
    | "productName"
    | "extraFields"
    | "scheduleImageStoredFileId"
    | "scheduleImageStoredFileIds"
  > & {
    manufacturerEnrichment?: FixtureManufacturerEnrichment | null;
  },
  search: OpenAiFixtureManufacturerSearch,
  site?: OfficialManufacturerSite,
  options?: { scheduleExtraFieldKeys?: readonly string[] }
): Promise<FixtureManufacturerEnrichment> {
  const scheduleExtraFieldKeys = options?.scheduleExtraFieldKeys ?? [];
  const snap = snapshotLineForProofCapture(line);
  const model = scheduleModelNumber(snap) ?? "";
  const merged = coerceManufacturerSearchDocumentUrls(mergeSearchWithOfficialSite(search, site));

  let officialDomain =
    merged.officialManufacturerDomain?.replace(/^www\./, "") ??
    site?.officialDomain ??
    deriveOfficialDomainFromSearchUrls(merged) ??
    null;

  if (officialDomain && isResellerHostname(officialDomain)) {
    officialDomain = site?.officialDomain ?? deriveOfficialDomainFromSearchUrls(merged);
  }

  const allowedDomains =
    site?.allowedDomains ??
    (officialDomain ? allowedDomainsForBrand(snap.manufacturer?.trim() ?? "", officialDomain) : []);

  const trustFields = trustSearchFilledFields(merged);

  const base: FixtureManufacturerEnrichment = {
    status: "low_confidence",
    confidence: trustFields ? (merged.confidence ?? 0) : Math.min(merged.confidence ?? 0, 0.45),
    scheduleModel: model || undefined,
    officialManufacturerDomain: officialDomain,
    productPageUrl: normalizeManufacturerCatalogUrl(merged.productPageUrl),
    specSheetUrl: normalizeManufacturerCatalogUrl(merged.specSheetUrl),
    primaryDocumentUrl: null,
    productImageUrl: safeHttpsUrl(merged.productImageUrl),
    scheduleImageStoredFileId: snap.scheduleImageStoredFileId ?? null,
    scheduleImageStoredFileIds: snap.scheduleImageStoredFileIds?.length
      ? snap.scheduleImageStoredFileIds
      : snap.scheduleImageStoredFileId
        ? [snap.scheduleImageStoredFileId]
        : undefined,
    modelMatchOnPage: false,
    filledFields: trustFields ? merged.filledFields : blankManufacturerFilledFields(),
    notes: trustFields
      ? merged.notes ?? null
      : [
          merged.notes,
          "OEM specs withheld until spec sheet PDF is downloaded and the order code is checked against the ordering guide.",
        ]
          .filter(Boolean)
          .join(" — "),
    searchedAt: new Date().toISOString(),
  };

  mergePriorManufacturerEnrichment(base, line.manufacturerEnrichment);

  const productNameHint =
    merged.filledFields?.productName?.trim() ||
    scheduleProductName(snap)?.trim() ||
    null;
  for (const candidateUrl of [base.productPageUrl, base.specSheetUrl]) {
    if (
      !candidateUrl ||
      !model ||
      isUserProvidedManufacturerEnrichment(merged.notes) ||
      isHeadlessOemDiscovery({ notes: merged.notes })
    ) {
      continue;
    }
    if (
      !oemProductUrlPlausible(candidateUrl, {
        productName: productNameHint,
        scheduleModel: model,
      })
    ) {
      stripBrokenManufacturerUrl(
        base,
        candidateUrl,
        `Manufacturer URL does not match schedule model family (${model.slice(0, 48)}) — removed wrong link.`
      );
    }
  }

  if (merged.rejectionReason?.trim()) {
    base.notes = [base.notes, merged.rejectionReason].filter(Boolean).join(" — ");
  }

  const urlHosts = [merged.productPageUrl, merged.specSheetUrl, merged.productImageUrl]
    .map((u) => hostnameFromUrl(safeHttpsUrl(u) ?? ""))
    .filter(Boolean) as string[];
  const anyResellerUrl = urlHosts.some((h) => isResellerHostname(h));
  const anyOfficialUrl =
    allowedDomains.length > 0 &&
    urlHosts.some((h) => isAllowedManufacturerHost(h, allowedDomains));

  if (!officialDomain || isResellerHostname(officialDomain)) {
    if (anyOfficialUrl) {
      const host = urlHosts.find((h) => isAllowedManufacturerHost(h, allowedDomains));
      if (host) officialDomain = host.replace(/^www\./, "");
    } else if (anyResellerUrl) {
      return finalizeManufacturerProof(base, {
        status: "reseller_blocked",
        model,
        hasPrimary: false,
        modelOk: false,
        hasProof: false,
        confOk: false,
        confRelaxed: false,
      });
    } else if (!site) {
      return finalizeManufacturerProof(base, {
        status: "not_found",
        model,
        hasPrimary: false,
        modelOk: false,
        hasProof: false,
        confOk: false,
        confRelaxed: false,
      });
    } else {
      officialDomain = site.officialDomain;
    }
    base.officialManufacturerDomain = officialDomain;
  }

  const primary =
    safeHttpsUrl(merged.specSheetUrl) && urlOnOfficialDomain(merged.specSheetUrl, allowedDomains)
      ? safeHttpsUrl(merged.specSheetUrl)
      : safeHttpsUrl(merged.productPageUrl) &&
          urlOnOfficialDomain(merged.productPageUrl, allowedDomains)
        ? safeHttpsUrl(merged.productPageUrl)
        : null;

  base.primaryDocumentUrl = primary;
  base.productPageUrl =
    base.productPageUrl && urlOnOfficialDomain(base.productPageUrl, allowedDomains)
      ? base.productPageUrl
      : null;
  base.specSheetUrl =
    base.specSheetUrl && urlOnOfficialDomain(base.specSheetUrl, allowedDomains)
      ? base.specSheetUrl
      : null;

  if (!base.productPageUrl && !base.specSheetUrl && site?.homepageUrl) {
    base.notes = [base.notes, `Official site: ${site.officialDomain}`].filter(Boolean).join(" — ");
  }

  const proofTargets = proofCaptureTargetUrls(base.specSheetUrl, base.productPageUrl);
  let capturedHtml = "";
  let pageUrlForOg: string | null = null;
  let proofCaptureOutcome: ProofCaptureOutcome =
    proofTargets.length > 0 ? "not_attempted" : "skipped_no_url";
  let proofCaptureTargetUrl: string | null = null;
  let catalogEval: CatalogMatchEvaluation = {
    tier: "none",
    acceptForEnrichment: false,
    gapTokens: [],
    oemCandidate: null,
  };

  for (const url of proofTargets) {
    proofCaptureTargetUrl = url;
    const attempt = await attemptProofCapture({
      url,
      line: snap,
      model,
      merged,
      allowedDomains,
      base,
      scheduleExtraFieldKeys,
    });
    if (attempt.capturedHtml) capturedHtml = attempt.capturedHtml;
    if (attempt.pageUrlForOg) pageUrlForOg = attempt.pageUrlForOg;
    if (attempt.ok) {
      proofCaptureOutcome = "ok";
      if (model) {
        catalogEval = evaluateCatalogMatch(model, base, capturedHtml, merged.notes);
        if (!base.modelMatchOnPage) {
          const fromSpec =
            url === base.specSheetUrl || url.toLowerCase().endsWith(".pdf");
          applyCatalogMatchEvaluation(base, model, catalogEval, fromSpec);
        }
      }
      const fromSpecSheet =
        url === base.specSheetUrl || url.toLowerCase().endsWith(".pdf");
      if (fromSpecSheet && catalogEval.acceptForEnrichment) {
        break;
      }
      const canonicalOpen = listScheduleSpecGapsAfterFill(snap, base.filledFields);
      const extraOpen = listScheduleExtraFieldGaps(
        snap,
        scheduleExtraFieldKeys,
        base.filledExtraFields
      );
      if (canonicalOpen.length === 0 && extraOpen.length === 0 && catalogEval.acceptForEnrichment) {
        break;
      }
      continue;
    }
    proofCaptureOutcome = attempt.outcome;
  }

  if (
    proofCaptureOutcome === "blocked" &&
    !merged.notes?.toLowerCase().includes("user-provided") &&
    !isHeadlessOemDiscovery({ notes: merged.notes })
  ) {
    for (const url of proofTargets) {
      stripBrokenManufacturerUrl(
        base,
        url,
        `Agent could not verify OEM URL — site blocked automated fetch: ${url.slice(0, 120)}`
      );
    }
    base.primaryDocumentUrl = null;
    base.notes = [
      base.notes,
      "Agent removed unverified manufacturer URL blocked by bot protection — paste the product or spec sheet URL manually.",
    ]
      .filter(Boolean)
      .join(" — ");
  }

  if (proofCaptureOutcome === "failed" && !capturedHtml.trim() && proofCaptureTargetUrl) {
    stripBrokenManufacturerUrl(
      base,
      proofCaptureTargetUrl,
      `Proof capture failed — manufacturer URL did not resolve: ${proofCaptureTargetUrl.slice(0, 120)}`
    );
    base.primaryDocumentUrl = null;
    base.notes = [
      base.notes,
      "Agent removed manufacturer URL(s) that returned 404 or failed verification.",
    ]
      .filter(Boolean)
      .join(" — ");
  }

  stripUnverifiedOemUrls(base, {
    proofCaptureOutcome,
    appendNote:
      "Agent removed unverified OEM URL(s) — paste the product or spec sheet link manually.",
  });
  restoreSpecUrlsFromProof(base);

  const urlsVerifiedForPrimary = shouldPersistOemUrls({
    notes: base.notes,
    proofCaptureOutcome,
    proofPageStoredFileId: base.proofPageStoredFileId,
    proofPageUrl: base.proofPageUrl,
    proofImageStoredFileId: base.proofImageStoredFileId,
    proofGuideImageStoredFileIds: base.proofGuideImageStoredFileIds,
    modelMatchOnPage: base.modelMatchOnPage,
    status: base.status,
    modelConfigurationCompleteness: base.modelConfigurationCompleteness,
  });

  if (
    urlsVerifiedForPrimary &&
    base.specSheetUrl &&
    urlOnOfficialDomain(base.specSheetUrl, allowedDomains)
  ) {
    base.primaryDocumentUrl = base.specSheetUrl;
  } else if (
    urlsVerifiedForPrimary &&
    base.productPageUrl &&
    urlOnOfficialDomain(base.productPageUrl, allowedDomains)
  ) {
    base.primaryDocumentUrl = base.productPageUrl;
  } else {
    base.primaryDocumentUrl = null;
  }

  await captureProductImageForEnrichment({
    line: snap,
    base,
    merged,
    allowedDomains,
    capturedHtml,
    pageUrlForOg,
  });

  if (model && !base.modelMatchOnPage && capturedHtml.trim()) {
    catalogEval = evaluateCatalogMatch(model, base, capturedHtml, merged.notes);
    applyCatalogMatchEvaluation(base, model, catalogEval, Boolean(base.specSheetUrl));
  } else if (model && capturedHtml.trim()) {
    catalogEval = evaluateCatalogMatch(model, base, capturedHtml, merged.notes);
  }

  const configuratorContext = catalogProofUrls(base).some((u) =>
    isManufacturerConfiguratorUrl(u)
  );

  if (model && capturedHtml.trim().length >= 80) {
    try {
      const resolution = await resolveManufacturerModelFromDocument(snap, capturedHtml, {
        sourceUrl: base.primaryDocumentUrl ?? proofCaptureTargetUrl,
        scheduleModel: model,
      });
      if (resolution) {
        applyManufacturerModelResolution(base, resolution, {
          scheduleModel: model,
          urls: catalogProofUrls(base),
          documentText: capturedHtml,
        });
      }
    } catch (error) {
      rethrowIfKeyVaultSecretError(error);
      throw error;
    }
  }

  const exactCatalog = isExactCatalogOnManufacturerDocument(
    base.resolvedModel ?? model,
    capturedHtml,
    merged.notes,
    ...catalogProofUrls(base)
  );

  // URL-based fallback: when the official OEM product page or spec sheet URL
  // contains the model code in its path (very common — manufacturers slug
  // their catalog pages and PDFs with the SKU, e.g. /datasheet/77416M12),
  // trust it as a model match even if the body content couldn't be parsed
  // (PDF edge cases, HTML unfetchable, etc.). catalogProofUrls already filter
  // to official-domain URLs so this can't be spoofed by reseller links.
  if (model && !base.modelMatchOnPage && exactCatalog) {
    base.modelMatchOnPage = true;
    base.notes = [
      base.notes,
      "Model # verified from official OEM URL path (catalog code in URL).",
    ]
      .filter(Boolean)
      .join(" — ");
  }

  if (
    model &&
    base.modelMatchOnPage &&
    configuratorContext &&
    !exactCatalog &&
    catalogEval.tier === "exact"
  ) {
    if (hasFilledFieldValues(base.filledFields, base.filledExtraFields, base.oemAdditionalFields)) {
      base.confidence = Math.max(base.confidence, MANUFACTURER_ENRICH_MIN_CONFIDENCE);
    }
    base.notes = [
      base.notes,
      "Configurator verified: schedule option codes align with the official OEM configure page (final order code is assembled on the manufacturer site).",
    ]
      .filter(Boolean)
      .join(" — ");
  }

  if (
    catalogEval.tier === "near" ||
    (catalogEval.tier === "configurable" &&
      base.modelMatchOnPage &&
      base.specSheetUrl?.trim() &&
      base.primaryDocumentUrl === base.specSheetUrl &&
      hasFilledFieldValues(base.filledFields, base.filledExtraFields, base.oemAdditionalFields))
  ) {
    base.confidence = Math.max(base.confidence, MANUFACTURER_ENRICH_MIN_CONFIDENCE);
  }

  Object.assign(
    base,
    shouldPersistOemUrls({
      notes: base.notes,
      proofCaptureOutcome,
      proofPageStoredFileId: base.proofPageStoredFileId,
      proofPageUrl: base.proofPageUrl,
      proofImageStoredFileId: base.proofImageStoredFileId,
      proofGuideImageStoredFileIds: base.proofGuideImageStoredFileIds,
      modelMatchOnPage: base.modelMatchOnPage,
      status: base.status,
      modelConfigurationCompleteness: base.modelConfigurationCompleteness,
    })
      ? complementManufacturerUrls(base)
      : base
  );
  restoreSpecUrlsFromProof(base);

  if (model) {
    applyFinalizedOrderCodeFromGuide(base, model);
  }

  const status = resolveManufacturerVerificationStatus({
    enrichment: base,
    scheduleModel: model,
    catalogEval,
  });

  const snapProof = manufacturerProofSnapshot(base);

  return finalizeManufacturerProof(base, {
    status,
    model: base.resolvedModel ?? model,
    scheduleModel: model,
    hasPrimary: snapProof.hasPrimary,
    modelOk: snapProof.catalogOk,
    hasProof: snapProof.hasProof,
    confOk: snapProof.confOk,
    confRelaxed: false,
    proofCaptureOutcome,
    proofCaptureTargetUrl,
    productPageUrl: base.productPageUrl,
    specSheetUrl: base.specSheetUrl,
    unknownConfigurationItems: base.unknownConfigurationItems,
    resolvedModel: base.resolvedModel,
  });
}

function finalizeManufacturerProof(
  base: FixtureManufacturerEnrichment,
  args: {
    status: FixtureManufacturerEnrichment["status"];
    model: string;
    scheduleModel?: string;
    hasPrimary: boolean;
    modelOk: boolean;
    hasProof: boolean;
    confOk: boolean;
    confRelaxed: boolean;
    proofCaptureOutcome?: ProofCaptureOutcome;
    proofCaptureTargetUrl?: string | null;
    productPageUrl?: string | null;
    specSheetUrl?: string | null;
    unknownConfigurationItems?: string[];
    resolvedModel?: string | null;
  }
): FixtureManufacturerEnrichment {
  const scheduleModel = args.scheduleModel ?? args.model;
  const prunedUnknowns = pruneUnknownConfigurationItems(scheduleModel, {
    ...base,
    status: args.status,
    unknownConfigurationItems: args.unknownConfigurationItems ?? base.unknownConfigurationItems,
  });

  const verificationIssues = sanitizeVerificationIssues([
    ...(args.status === "verified"
      ? []
      : buildManufacturerVerificationIssues({
          status: args.status,
          confidence: base.confidence,
          hasPrimary: args.hasPrimary,
          modelOk: args.modelOk,
          hasProof: args.hasProof,
          confOk: args.confOk,
          confRelaxed: args.confRelaxed,
          scheduleModel,
          resolvedModel: args.resolvedModel ?? base.resolvedModel,
          officialManufacturerDomain: base.officialManufacturerDomain,
          productPageUrl: args.productPageUrl ?? base.productPageUrl,
          specSheetUrl: args.specSheetUrl ?? base.specSheetUrl,
          proofCaptureOutcome: args.proofCaptureOutcome,
          proofCaptureTargetUrl: args.proofCaptureTargetUrl,
          unknownConfigurationItems: prunedUnknowns,
        })),
    ...unknownConfigurationIssueLines(prunedUnknowns, scheduleModel),
  ]);

  const payload = {
    ...base,
    status: args.status,
    unknownConfigurationItems: prunedUnknowns.length ? prunedUnknowns : undefined,
    notes: clampManufacturerEnrichmentNotes(base.notes),
    modelResolutionNotes: clampManufacturerEnrichmentNotes(base.modelResolutionNotes, 500),
    verificationIssues: verificationIssues.length ? verificationIssues : undefined,
  };
  const parsed = fixtureManufacturerEnrichmentSchema.safeParse(payload);
  if (parsed.success) return parsed.data;
  return fixtureManufacturerEnrichmentSchema.parse({
    ...payload,
    notes: clampManufacturerEnrichmentNotes(base.notes, 400),
    modelResolutionNotes: null,
    verificationIssues: verificationIssues.slice(0, 4),
    unknownConfigurationItems: base.unknownConfigurationItems?.slice(0, 6),
    agentTrace: undefined,
  });
}
