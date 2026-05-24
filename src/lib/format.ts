export function formatCurrency(n: number, compact = false) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 0,
  }).format(n);
}

/** Parse prose amounts like "approximately 11 billion USD". */
export function parseLooseUsdAmount(raw: string): number | null {
  let t = raw.trim().toLowerCase();
  if (!t) return null;

  t = t.replace(/^[$€£]\s*/, "");
  t = t
    .replace(/\b(approximately|approx\.?|about|around|~)\b/g, " ")
    .replace(/\b(usd|us\s*dollars?|dollars?)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const wordScale = t.match(/([\d,.]+)\s*(billion|million|thousand|bil|bn|mm|b|m|k)\b/);
  if (wordScale) {
    const num = parseFloat(wordScale[1]!.replace(/,/g, ""));
    const unit = wordScale[2]!;
    const mult = /billion|bil|bn|^b$/.test(unit)
      ? 1_000_000_000
      : /million|mm|^m$/.test(unit)
        ? 1_000_000
        : 1_000;
    if (Number.isFinite(num)) return num * mult;
  }

  const suffix = t.match(/^([\d,.]+)\s*([bmk])\b/);
  if (suffix) {
    const num = parseFloat(suffix[1]!.replace(/,/g, ""));
    const mult =
      suffix[2] === "b" ? 1_000_000_000 : suffix[2] === "m" ? 1_000_000 : 1_000;
    if (Number.isFinite(num)) return num * mult;
  }

  const plain = t.replace(/,/g, "");
  const n = Number(plain);
  return Number.isFinite(n) ? n : null;
}

/** e.g. `$11 billion`, `$250 million` */
export function formatUsdAmountInWords(amount: number): string {
  const abs = Math.abs(amount);
  const prefix = amount < 0 ? "-$" : "$";

  const scale = (value: number, unit: string) => {
    const n =
      Number.isInteger(value) ?
        value.toLocaleString("en-US", { maximumFractionDigits: 0 })
      : value.toLocaleString("en-US", { maximumFractionDigits: 1 });
    return `${prefix}${n} ${unit}`;
  };

  if (abs >= 1_000_000_000) return scale(abs / 1_000_000_000, "billion");
  if (abs >= 1_000_000) return scale(abs / 1_000_000, "million");
  if (abs >= 1_000) return scale(abs / 1_000, "thousand");
  return formatCurrency(amount, false);
}

/** Display loose USD strings as `~$11 billion` when approximate. */
export function formatLooseUsdDisplay(raw: string): string | null {
  const amount = parseLooseUsdAmount(raw);
  if (amount == null || !Number.isFinite(amount)) return null;

  const formatted = formatUsdAmountInWords(amount);
  const approx =
    /\b(approximately|approx\.?|about|around|~)\b/i.test(raw) || raw.trim().startsWith("~");
  return approx ? formatted.replace(/^\$/, "~$").replace(/^-\$/, "-~$") : formatted;
}

export function formatPercent(n: number, digits = 1) {
  return `${n.toFixed(digits)}%`;
}

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function dayLabel(d: 0 | 1 | 2 | 3 | 4 | 5 | 6) {
  return dayNames[d];
}
