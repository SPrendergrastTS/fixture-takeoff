import { formatCurrency } from "@/lib/format";

/** Recharts Tooltip formatter — accepts unknown payload values */
export function currencyTooltipFormatter(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return formatCurrency(value);
  }
  if (typeof value === "string") {
    const n = Number(value);
    if (Number.isFinite(n)) return formatCurrency(n);
  }
  return "";
}
