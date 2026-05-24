/** Basic shape check — not full RFC validation. */
const USABLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Cloudflare / scraper placeholders that are not deliverable addresses. */
const PLACEHOLDER_EMAIL =
  /\[email\s*protected\]|email\s*protected|\[email\u00a0protected\]/i;

export function decodeCloudflareEmailProtection(hex: string): string | null {
  const h = hex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(h) || h.length < 4 || h.length % 2 !== 0) return null;
  const key = parseInt(h.slice(0, 2), 16);
  if (!Number.isFinite(key)) return null;
  let out = "";
  for (let i = 2; i < h.length; i += 2) {
    const byte = parseInt(h.slice(i, i + 2), 16);
    if (!Number.isFinite(byte)) return null;
    out += String.fromCharCode(byte ^ key);
  }
  return out;
}

export function sanitizeContactEmail(
  raw: string | null | undefined
): string | undefined {
  const t = raw?.trim();
  if (!t) return undefined;
  if (PLACEHOLDER_EMAIL.test(t)) return undefined;
  if (/^\[.+\]$/.test(t)) return undefined;
  if (!USABLE_EMAIL_RE.test(t)) return undefined;
  return t.slice(0, 320);
}

/** Resolve mailto href + optional Cloudflare attrs on the same `<a>` tag. */
export function emailFromMailtoHref(
  hrefEmail: string,
  anchorHtml?: string | null
): string | undefined {
  let decoded = hrefEmail;
  try {
    decoded = decodeURIComponent(hrefEmail.replace(/^mailto:/i, ""));
  } catch {
    decoded = hrefEmail.replace(/^mailto:/i, "");
  }
  const direct = sanitizeContactEmail(decoded);
  if (direct) return direct;

  const html = anchorHtml ?? "";
  const cfAttr = /data-cfemail=["']([0-9a-f]+)["']/i.exec(html);
  if (cfAttr?.[1]) {
    const fromAttr = sanitizeContactEmail(
      decodeCloudflareEmailProtection(cfAttr[1]) ?? undefined
    );
    if (fromAttr) return fromAttr;
  }
  const prot = /email-protection#([0-9a-f]+)/i.exec(html);
  if (prot?.[1]) {
    return sanitizeContactEmail(decodeCloudflareEmailProtection(prot[1]) ?? undefined);
  }
  return undefined;
}
