import {
  scheduleModelConfigTokens,
  SCHEDULE_MODEL_PLACEHOLDER_RE,
} from "@/lib/services/fixtureManufacturerWeb.service";

const ORDERING_GUIDE_CONFIRM_RE =
  /^Spec sheet ordering guide — confirm:\s*(.+)$/i;

export function orderingGuideTokenFromUnknownItem(item: string): string | null {
  const confirm = ORDERING_GUIDE_CONFIRM_RE.exec(item.trim());
  return confirm?.[1]?.trim() ?? null;
}

const STALE_GENERIC_REVIEW_RE =
  /^(OEM catalog not fully verified|Some order-code segments need confirmation|Agent read the spec sheet but could not fully decode)/i;

type UnknownItemEnrichment = {
  status?: string;
  modelMatchOnPage?: boolean;
  modelConfigurationCompleteness?: number;
  unknownConfigurationItems?: readonly string[];
};

/** Remove schedule-redundant and stale generic flags after verification succeeds. */
export function pruneUnknownConfigurationItems(
  scheduleModel: string,
  enrichment: UnknownItemEnrichment
): string[] {
  const base = pruneScheduleRedundantUnknownItems(
    scheduleModel,
    enrichment.unknownConfigurationItems
  );

  const deduped = pruneSpeculativeUnknownItems(scheduleModel, base);

  const configured =
    enrichment.status === "verified" ||
    enrichment.status === "incomplete" ||
    enrichment.modelMatchOnPage === true ||
    (enrichment.modelConfigurationCompleteness ?? 0) >= 0.85;

  if (!configured) return deduped;

  return deduped.filter((item) => !STALE_GENERIC_REVIEW_RE.test(item.trim()));
}

/** Drop LLM flags that contradict a populated schedule order code. */
export function pruneSpeculativeUnknownItems(
  scheduleModel: string,
  items: readonly string[]
): string[] {
  if (!scheduleModel.trim() || items.length === 0) return [...items];

  const tokens = scheduleModelConfigTokens(scheduleModel);
  const scheduleUpper = scheduleModel.trim().toUpperCase();
  const leadFamily = tokens[0]?.toUpperCase() ?? "";

  return items.filter((item) => {
    const lower = item.trim().toLowerCase();

    if (
      /product family/.test(lower) &&
      leadFamily.length >= 2 &&
      scheduleUpper.includes(leadFamily)
    ) {
      return false;
    }

    if (
      /optic|distribution|beam/.test(lower) &&
      /not specified|not listed|not found|pick it from/.test(lower) &&
      (/\b(SO|R|AWL|FLSH|ASYM|SYM|DIR|IND|RFL|WIDE|NARROW)\b/i.test(scheduleModel) ||
        tokens.length >= 5)
    ) {
      return false;
    }

    return true;
  });
}

/** Drop "confirm X" lines when X is already part of the schedule model # the user provided. */
export function pruneScheduleRedundantUnknownItems(
  scheduleModel: string,
  items: readonly string[] | undefined
): string[] {
  if (!items?.length || !scheduleModel.trim()) return [...(items ?? [])];

  const scheduleUpper = scheduleModel.trim().toUpperCase();
  const scheduleTokens = new Set(
    scheduleModelConfigTokens(scheduleModel).map((t) => t.toUpperCase())
  );

  return items.filter((item) => {
    const trimmed = item.trim();
    if (!trimmed) return false;

    const confirm = ORDERING_GUIDE_CONFIRM_RE.exec(trimmed);
    if (confirm) {
      const token = confirm[1]!.trim().toUpperCase();
      if (scheduleTokens.has(token) || scheduleUpper.includes(token)) {
        return false;
      }
    }

    return true;
  });
}

/** Plain-English copy for HITL banners — no "Human review — unconfirmed" jargon. */
export function plainEnglishGapLine(raw: string): string {
  let text = raw.trim();
  if (!text) return text;

  text = text.replace(/^Human review\s*[—–-]\s*unconfirmed:\s*/i, "");

  const confirm = ORDERING_GUIDE_CONFIRM_RE.exec(text);
  if (confirm) {
    const token = confirm[1]!.trim();
    return `Check “${token}” on the spec sheet ordering guide.`;
  }

  if (/^OEM catalog corrected from schedule:/i.test(text)) {
    return "Catalog number was reformatted to match the manufacturer’s ordering guide (e.g. spaces → dashes).";
  }

  if (/^Order code partially configured/i.test(text)) {
    return "Most of the order code was decoded from the spec sheet — a few items below still need checking.";
  }

  if (/^Model mismatch:/i.test(text)) {
    return "Schedule model # differs from what we found on the manufacturer site — verify which is correct.";
  }

  if (/^Agent read the spec sheet but could not fully decode/i.test(text)) {
    return "We read the spec sheet but couldn’t fully decode the order code from the ordering guide.";
  }

  if (/^Agent could not validate ordering segment/i.test(text)) {
    return text
      .replace(
        /Agent could not validate ordering segment “([^”]+)” on the spec sheet guide — check the ordering guide screenshot\.?/i,
        "Check “$1” on the spec sheet ordering guide screenshot."
      )
      .replace(/Agent could not validate ordering segment/i, "Check this segment on the spec sheet ordering guide");
  }

  const labeled = /^(.+?)\s*[—–-]\s*(.+)$/.exec(text);
  if (labeled) {
    const label = labeled[1]!.trim();
    const reason = labeled[2]!.trim();
    const reasonLower = reason.toLowerCase();

    const field = label
      .replace(/\bexact\b/i, "")
      .replace(/\bcode\b/i, "")
      .trim()
      .toLowerCase();

    if (/product family/.test(field) && /not found|not in the document|not on/i.test(reasonLower)) {
      return "We couldn’t find this product family on the spec sheet.";
    }
    if (/fixture length|length/.test(field) && /plan|refer to|schedule states/i.test(reasonLower)) {
      return "Length isn’t on the schedule (drawing says “see plans”) — confirm the actual length on the spec sheet or drawing.";
    }
    if (/optic|distribution|beam/.test(field) && /not specified|not found|unclear/i.test(reasonLower)) {
      return "Optic / light distribution type isn’t listed on the schedule or spec sheet — pick it from the ordering guide.";
    }
    if (/finish/.test(field) && /unclear|not specified|not found/i.test(reasonLower)) {
      return "Finish color isn’t clear from the schedule — confirm it on the spec sheet ordering guide.";
    }
    if (/mounting/.test(field) && /not|unclear|unconfirmed/i.test(reasonLower)) {
      return "Mounting type needs confirmation on the spec sheet ordering guide.";
    }
    if (/voltage|driver|dimming|cct|color temp|wattage|lumens|cri/.test(field)) {
      return `${label} — ${reasonLower.endsWith(".") ? reasonLower.slice(0, -1) : reasonLower}. Check the spec sheet ordering guide.`;
    }
    if (/not found|not in the document|not specified|not on/i.test(reasonLower)) {
      return `${label} wasn’t found on the spec sheet — confirm it on the ordering guide.`;
    }
    if (/schedule unclear|schedule states|refer to plan/i.test(reasonLower)) {
      return `${label} isn’t clear on the schedule — confirm it on the spec sheet.`;
    }

    const sentence = reason.endsWith(".") ? reason : `${reason}.`;
    return `${label}: ${sentence}`;
  }

  if (/is configuration-dependent/i.test(text)) {
    return text.replace(
      /is configuration-dependent — confirm the value in the spec sheet ordering guide\.?/i,
      "depends on configuration — confirm the value on the spec sheet ordering guide."
    );
  }

  if (/^Missing product page URL\.?$/i.test(text)) {
    return "Add the manufacturer product page URL.";
  }
  if (/^Missing spec sheet PDF URL\.?$/i.test(text)) {
    return "Add the spec sheet PDF URL.";
  }
  if (/^Fix anything incorrect below/i.test(text)) {
    return "Update anything incorrect below, then click Retry lookup.";
  }
  if (/^Click Retry lookup/i.test(text)) {
    return text;
  }

  return text.endsWith(".") || text.endsWith("?") ? text : `${text}.`;
}

/** Human-review lines for unconfirmed OEM configuration segments (shared by UI + services). */
export function unknownConfigurationIssueLines(
  items: readonly string[] | undefined,
  scheduleModel?: string
): string[] {
  if (!items?.length) return [];
  const pruned = scheduleModel?.trim()
    ? pruneUnknownConfigurationItems(scheduleModel, {
        unknownConfigurationItems: items,
      })
    : [...items];

  return pruned.map((item) => plainEnglishGapLine(item.trim()));
}

/** Whether a catalog gap token should become a human-review flag (configurable fixtures). */
export function shouldFlagCatalogGapForReview(
  token: string,
  scheduleModel: string,
  tier: "exact" | "near" | "configurable" | "none"
): boolean {
  const t = token.trim();
  if (!t) return false;
  if (SCHEDULE_MODEL_PLACEHOLDER_RE.test(t)) return true;
  if (tier === "configurable") {
    return scheduleModelConfigTokens(scheduleModel).some(
      (seg) => seg.toUpperCase() === t.toUpperCase()
    );
  }
  if (tier === "near") {
    return !scheduleModelConfigTokens(scheduleModel).some(
      (seg) => seg.toUpperCase() === t.toUpperCase()
    );
  }
  return true;
}
