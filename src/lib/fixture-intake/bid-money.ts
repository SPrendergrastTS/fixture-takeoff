export type BidMoneyCurrency = "EUR" | "GBP" | "USD" | "UNKNOWN";

type ParsedBidMoney = {
  amount: number;
  currency: BidMoneyCurrency | null;
};

const BID_MONEY_DECIMAL_FORMAT = new Intl.NumberFormat("en-GB", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const BID_MONEY_CURRENCY_FORMATTERS: Record<Exclude<BidMoneyCurrency, "UNKNOWN">, Intl.NumberFormat> = {
  EUR: new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
  GBP: new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
  USD: new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
};

export function parseBidMoney(value: string | null | undefined): number | null {
  return parseBidMoneyValue(value)?.amount ?? null;
}

export function parseBidMoneyValue(value: string | null | undefined): ParsedBidMoney | null {
  const normalized = normalizeBidMoneyText(value);
  if (!normalized) return null;

  const numberTokens = normalized.match(/-?\d[\d\s.,']*/g);
  if (!numberTokens) return null;

  for (const token of numberTokens.slice().reverse()) {
    const amount = parseBidMoneyNumberToken(token);
    if (amount != null) {
      return {
        amount,
        currency: bidMoneyCurrency(normalized),
      };
    }
  }

  return null;
}

export function bidMoneyCurrency(value: string | null | undefined): BidMoneyCurrency | null {
  const normalized = normalizeBidMoneyText(value);
  if (!normalized) return null;

  if (/[€]/.test(normalized) || /\bEUR\b/i.test(normalized)) return "EUR";
  if (/[£]/.test(normalized) || /\bGBP\b/i.test(normalized)) return "GBP";
  if (/[$]/.test(normalized) || /\bUSD\b/i.test(normalized)) return "USD";
  return null;
}

export function formatBidMoneyValue(value: string | null | undefined): string {
  const normalized = normalizeBidMoneyText(value);
  if (!normalized) return "";

  if (/%/.test(normalized)) return formatBidPercentValue(normalized);

  const parsed = parseBidMoneyValue(normalized);
  if (!parsed) return normalized;

  return formatBidMoneyAmount(parsed.amount, parsed.currency);
}

export function formatBidMoneyAmount(
  amount: number | null | undefined,
  currency: BidMoneyCurrency | null | undefined
): string {
  if (amount == null || !Number.isFinite(amount)) return "";
  if (currency === "EUR" || currency === "GBP" || currency === "USD") {
    return BID_MONEY_CURRENCY_FORMATTERS[currency].format(amount);
  }
  return BID_MONEY_DECIMAL_FORMAT.format(amount);
}

export function firstBidMoneyCurrency(
  ...values: Array<string | null | undefined>
): BidMoneyCurrency | null {
  for (const value of values) {
    const currency = bidMoneyCurrency(value);
    if (currency) return currency;
  }
  return null;
}

function normalizeBidMoneyText(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/Â£|Ã‚Â£/g, "£")
    .replace(/â‚¬|Ã¢â€šÂ¬/g, "€")
    .replace(/\s+/g, " ")
    .trim();
}

function parseBidMoneyNumberToken(token: string): number | null {
  const compact = token
    .replace(/[\s']/g, "")
    .replace(/[.,]+$/g, "")
    .replace(/^-+(?=\D*$)/, "");
  if (!/\d/.test(compact)) return null;

  const lastDot = compact.lastIndexOf(".");
  const lastComma = compact.lastIndexOf(",");
  const decimalSeparator =
    lastDot >= 0 && lastComma >= 0
      ? lastDot > lastComma
        ? "."
        : ","
      : lastComma >= 0
        ? singleSeparatorIsDecimal(compact, ",")
          ? ","
          : null
        : lastDot >= 0
          ? singleSeparatorIsDecimal(compact, ".")
            ? "."
            : null
          : null;
  const thousandsSeparator =
    decimalSeparator === "."
      ? ","
      : decimalSeparator === ","
        ? "."
        : /,/.test(compact)
          ? ","
          : /\./.test(compact)
            ? "."
            : null;
  let normalized = compact;
  if (thousandsSeparator) {
    normalized = normalized.replace(new RegExp(`\\${thousandsSeparator}`, "g"), "");
  }
  if (decimalSeparator) {
    normalized = normalized.replace(decimalSeparator, ".");
  }
  normalized = normalized.replace(/[^0-9.-]/g, "");

  const amount = Number.parseFloat(normalized);
  return Number.isFinite(amount) ? amount : null;
}

function singleSeparatorIsDecimal(value: string, separator: "." | ","): boolean {
  const index = value.lastIndexOf(separator);
  if (index < 0) return false;

  const decimals = value.length - index - 1;
  const whole = value.slice(0, index).replace(/[^0-9-]/g, "");
  if (decimals === 0) return false;
  if (decimals === 2) return true;
  if (decimals === 1 && whole.length > 0) return true;
  return decimals !== 3;
}

function formatBidPercentValue(value: string): string {
  const token = value.match(/-?\d[\d\s.,']*/)?.[0];
  const amount = token ? parseBidMoneyNumberToken(token) : null;
  if (amount == null) return value;
  const formatted = amount.toLocaleString("en-GB", {
    maximumFractionDigits: 2,
  });
  return `${formatted}%`;
}
