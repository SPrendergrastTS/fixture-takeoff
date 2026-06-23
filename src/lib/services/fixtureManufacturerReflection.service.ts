/**
 * Phase C — LLM reflection over successful peers vs failures within a brand.
 *
 * After Phase A (peer template) and Phase B (sitemap) have exhausted
 * deterministic options, this phase asks an LLM to look at:
 *   - what URL patterns worked for sibling fixtures from the same brand,
 *   - what failed for the unresolved fixtures,
 * and propose 1–2 concrete URLs per failed fixture to try.
 *
 * Each suggestion is then verified via real HTTP fetch + content sniffing
 * (no trust in the LLM beyond what we can verify on-disk). When a suggested
 * URL really is a PDF on the manufacturer's allowed domain, it's saved to the
 * fixture row via captureManufacturerProof.
 *
 * Hard-bounded: ≤ N suggestions per failed fixture × at most M failures per
 * brand call. Fails fast when Key Vault OpenAI credentials are unavailable.
 */

import { getOpenAiApiKey } from "@/lib/env";
import {
  attachPeerTemplateNote,
  type BrandRescueSummary,
  type CrossFixtureRetryReason,
} from "@/lib/services/fixtureManufacturerCrossFixture.service";
import {
  fetchDocumentWithCap,
  hostnameFromUrl,
  isAllowedManufacturerHost,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { captureManufacturerProof } from "@/lib/services/fixtureManufacturerProofCapture.service";
import { applyManufacturerEnrichmentToLine } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import { collectScheduleExtraFieldKeys } from "@/lib/services/fixtureScheduleManufacturerGaps";
import { openAiFixtureManufacturerSearchSchema } from "@/schemas/fixtureManufacturerEnrichment";
import type { BrandScratchpad } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";
import type {
  OfficialManufacturerSite,
  OpenAiFixtureManufacturerSearch,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  scheduleProductName,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";
import { needsManufacturerDocumentCompletion } from "@/lib/services/fixtureManufacturerCompletion.service";
import { z } from "zod";

const OPENAI_RESPONSES = "https://api.openai.com/v1/responses";
const REFLECTION_MODEL = "gpt-4o";

const MAX_FAILURES_PER_REFLECTION = 5;
const MAX_SUGGESTIONS_PER_FIXTURE = 2;
const REFLECTION_TIMEOUT_MS = 45_000;

const reflectionSchema = z.object({
  rationale: z.string().max(800).nullable().optional(),
  fixtures: z
    .array(
      z.object({
        tag: z.string().min(1).max(20),
        hypothesis: z.string().max(400),
        suggestions: z
          .array(
            z.object({
              url: z.string().url(),
              kind: z.enum(["spec", "product"]),
              rationale: z.string().max(200).nullable().optional(),
            })
          )
          .max(MAX_SUGGESTIONS_PER_FIXTURE),
      })
    )
    .max(MAX_FAILURES_PER_REFLECTION),
});

type ReflectionOutput = z.infer<typeof reflectionSchema>;

function reflectionJsonSchema(): Record<string, unknown> {
  // NOTE: OpenAI's strict json_schema mode requires EVERY property in
  // `properties` to also be in `required`. Use nullable types for optional.
  return {
    type: "object",
    additionalProperties: false,
    required: ["rationale", "fixtures"],
    properties: {
      rationale: { type: ["string", "null"] },
      fixtures: {
        type: "array",
        maxItems: MAX_FAILURES_PER_REFLECTION,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["tag", "hypothesis", "suggestions"],
          properties: {
            tag: { type: "string" },
            hypothesis: { type: "string" },
            suggestions: {
              type: "array",
              maxItems: MAX_SUGGESTIONS_PER_FIXTURE,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["url", "kind", "rationale"],
                properties: {
                  url: { type: "string" },
                  kind: { type: "string", enum: ["spec", "product"] },
                  rationale: { type: ["string", "null"] },
                },
              },
            },
          },
        },
      },
    },
  };
}

function extractResponseText(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.output_text === "string" && obj.output_text.trim()) {
    return obj.output_text;
  }
  const output = Array.isArray(obj.output) ? obj.output : [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = Array.isArray((item as Record<string, unknown>).content)
      ? ((item as Record<string, unknown>).content as unknown[])
      : [];
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const text = (block as Record<string, unknown>).text;
      if (typeof text === "string" && text.trim()) return text;
    }
  }
  return null;
}

function needsReflection(line: FixtureScheduleLineDraft): boolean {
  return needsManufacturerDocumentCompletion(line);
}

/**
 * Build the structured prompt input for one brand's reflection call.
 * Exposed for tests.
 */
export function buildReflectionInput(input: {
  brand: string;
  officialDomain: string | null;
  peers: ReadonlyArray<{
    tag: string;
    productName: string | null;
    model: string | null;
    productPageUrl: string | null;
    specSheetUrl: string | null;
  }>;
  failures: ReadonlyArray<{
    tag: string;
    productName: string | null;
    model: string | null;
    notes: string | null;
    productPageUrl: string | null;
  }>;
}): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    "You are a procurement reasoning assistant for lighting fixture schedules.",
    "You are given a brand and a set of sibling fixtures from the SAME manufacturer.",
    "Some siblings already have product page or spec sheet URLs on the OEM's official site.",
    "Other siblings failed to find any URLs.",
    "Your job: study the URL patterns of the successful siblings and propose 1–2 specific URL candidates per failed fixture.",
    "",
    "Rules:",
    "- Suggest only URLs on the OEM's official domain.",
    "- Prefer spec sheet PDFs when the brand publishes them at predictable paths.",
    "- Do not invent URLs that contain a different model than the failed fixture's.",
    "- If you cannot propose a confident suggestion for a fixture, omit it from the output.",
    "- Each `url` must be fully-qualified (https://...).",
    "- Keep `hypothesis` short (one sentence describing the pattern you spotted).",
  ].join("\n");

  const peersList = input.peers
    .slice(0, 8)
    .map(
      (p) =>
        `- [${p.tag}] product="${p.productName ?? ""}", model="${p.model ?? ""}", productPage=${p.productPageUrl ?? "—"}, specSheet=${p.specSheetUrl ?? "—"}`
    )
    .join("\n");

  const failuresList = input.failures
    .slice(0, MAX_FAILURES_PER_REFLECTION)
    .map(
      (f) =>
        `- [${f.tag}] product="${f.productName ?? ""}", model="${f.model ?? ""}", currentProductPage=${f.productPageUrl ?? "—"}, notes=${f.notes ?? "—"}`
    )
    .join("\n");

  const userPrompt = [
    `Brand: ${input.brand}`,
    `Official domain: ${input.officialDomain ?? "(unknown)"}`,
    "",
    "Successful sibling fixtures (use these as templates):",
    peersList || "  (none)",
    "",
    "Failed fixtures (propose URLs for these):",
    failuresList || "  (none)",
    "",
    "Return JSON matching the provided schema.",
  ].join("\n");

  return { systemPrompt, userPrompt };
}

async function callReflectionLlm(
  systemPrompt: string,
  userPrompt: string
): Promise<ReflectionOutput | null> {
  const apiKey = await getOpenAiApiKey();

  const body = {
    model: REFLECTION_MODEL,
    input: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "fixture_reflection",
        strict: true,
        schema: reflectionJsonSchema(),
      },
    },
  };

  let res: Response;
  try {
    res = await fetch(OPENAI_RESPONSES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REFLECTION_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(
      `OpenAI reflection request failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `OpenAI reflection failed: HTTP ${res.status} ${res.statusText} ${body.slice(0, 500)}`.trim()
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    throw new Error(
      `OpenAI reflection returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const text = extractResponseText(data);
  if (!text) throw new Error("OpenAI reflection returned no output text.");

  try {
    const parsed = reflectionSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new Error(parsed.error.issues.map((issue) => issue.message).join("; "));
    }
    return parsed.data;
  } catch (error) {
    throw new Error(
      `OpenAI reflection output could not be parsed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function syntheticSearchForUrl(
  productPageUrl: string | null,
  specSheetUrl: string | null,
  officialDomain: string | null,
  hypothesis: string
): OpenAiFixtureManufacturerSearch {
  return openAiFixtureManufacturerSearchSchema.parse({
    officialManufacturerDomain: officialDomain ?? null,
    productPageUrl: safeHttpsUrl(productPageUrl),
    specSheetUrl: safeHttpsUrl(specSheetUrl),
    productImageUrl: null,
    confidence: 0.85,
    modelMatchOnPage: false,
    filledFields: {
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
    },
    notes: `Reflection hypothesis: ${hypothesis.slice(0, 200)}`,
    rejectionReason: null,
  });
}

export async function runBrandReflection(input: {
  scratchpad: BrandScratchpad;
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  site: OfficialManufacturerSite | undefined;
  organizationId?: string | null;
  shouldAbort?: () => boolean | Promise<boolean>;
}): Promise<{
  fixtures: { index: number; line: FixtureScheduleLineDraft }[];
  summary: BrandRescueSummary | null;
}> {
  void input.organizationId;
  const { scratchpad, site, shouldAbort } = input;
  if (await shouldAbort?.()) {
    return { fixtures: input.fixtures, summary: null };
  }

  const peers = scratchpad.getPeers();
  if (peers.length < 1) return { fixtures: input.fixtures, summary: null };

  const failures: typeof input.fixtures = input.fixtures.filter((f) =>
    needsReflection(f.line)
  );
  if (failures.length === 0) return { fixtures: input.fixtures, summary: null };

  const officialDomain = site?.officialDomain ?? scratchpad.officialDomain;
  const allowedDomains = site?.allowedDomains ?? (officialDomain ? [officialDomain] : []);
  const brand = scratchpad.displayName;

  const { systemPrompt, userPrompt } = buildReflectionInput({
    brand,
    officialDomain,
    peers: peers.map((p) => ({
      tag: p.tag,
      productName: p.productName,
      model: p.model,
      productPageUrl: p.productPageUrl,
      specSheetUrl: p.specSheetUrl,
    })),
    failures: failures.slice(0, MAX_FAILURES_PER_REFLECTION).map((f) => ({
      tag: f.line.tag,
      productName: scheduleProductName(f.line),
      model: scheduleModelNumber(f.line),
      notes: f.line.manufacturerEnrichment?.notes ?? null,
      productPageUrl: f.line.manufacturerEnrichment?.productPageUrl ?? null,
    })),
  });

  const reflection = await callReflectionLlm(systemPrompt, userPrompt);
  if (!reflection || reflection.fixtures.length === 0) {
    return { fixtures: input.fixtures, summary: null };
  }

  const suggestionsByTag = new Map(
    reflection.fixtures.map((f) => [f.tag.trim().toUpperCase(), f] as const)
  );

  const scheduleExtraFieldKeys = collectScheduleExtraFieldKeys(
    input.fixtures.map((f) => f.line)
  );

  const out: { index: number; line: FixtureScheduleLineDraft }[] = [];
  const attempted: CrossFixtureRetryReason[] = [];
  let upgraded = 0;

  for (const { index, line } of input.fixtures) {
    if (await shouldAbort?.()) {
      out.push({ index, line });
      continue;
    }
    const tagKey = line.tag.trim().toUpperCase();
    const plan = suggestionsByTag.get(tagKey);
    if (!plan || !needsReflection(line)) {
      out.push({ index, line });
      continue;
    }

    const triedUrls: string[] = [];
    let upgradedLine = line;
    let hitUrl: string | null = null;
    let savedKind: "saved_spec_sheet" | "saved_product_page" | null = null;

    for (const suggestion of plan.suggestions) {
      const safe = safeHttpsUrl(suggestion.url);
      if (!safe) continue;
      if (scratchpad.wasAttempted(safe)) continue;

      const host = hostnameFromUrl(safe);
      if (!host) continue;
      if (allowedDomains.length > 0 && !isAllowedManufacturerHost(host, allowedDomains)) {
        continue;
      }

      triedUrls.push(safe);
      scratchpad.markAttempted(safe);

      const fetched = await fetchDocumentWithCap(safe);
      if (fetched.kind === "error" || fetched.kind === "blocked") continue;

      const isPdf = fetched.kind === "pdf";
      const search = syntheticSearchForUrl(
        isPdf ? null : fetched.finalUrl,
        isPdf ? fetched.finalUrl : null,
        officialDomain,
        plan.hypothesis
      );

      try {
        const proof = await captureManufacturerProof(line, search, site, {
          scheduleExtraFieldKeys,
        });
        upgradedLine = applyManufacturerEnrichmentToLine(line, proof);
        const ne = upgradedLine.manufacturerEnrichment;
        const savedSpec = Boolean(ne?.specSheetUrl?.trim());
        const savedProduct = Boolean(ne?.productPageUrl?.trim());
        if (savedSpec || savedProduct) {
          hitUrl = fetched.finalUrl;
          savedKind = savedSpec ? "saved_spec_sheet" : "saved_product_page";
          scratchpad.recordPeer(upgradedLine);
          break;
        }
      } catch (error) {
        throw error;
      }
    }

    const reason: CrossFixtureRetryReason = {
      tag: line.tag.trim(),
      strategy: "reflection",
      templateUsed: plan.hypothesis,
      candidatesTried: triedUrls,
      hit: hitUrl ?? undefined,
      outcome:
        savedKind ??
        (triedUrls.length === 0
          ? "no_candidates"
          : "no_hit"),
    };
    attempted.push(reason);
    if (savedKind) {
      upgraded++;
      out.push({
        index,
        line: {
          ...upgradedLine,
          manufacturerEnrichment: attachPeerTemplateNote(
            upgradedLine.manufacturerEnrichment,
            reason
          ),
        },
      });
    } else {
      out.push({ index, line });
    }
  }

  return {
    fixtures: out,
    summary: {
      brandKey: scratchpad.brandKey,
      attempted,
      upgraded,
    },
  };
}
