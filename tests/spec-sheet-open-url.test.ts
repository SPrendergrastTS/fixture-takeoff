import { describe, expect, it } from "vitest";

import { resolveSpecSheetDisplayUrl, specSheetOpenUrl } from "@/lib/services/spec-searcher/order-code-builder";

describe("specSheetOpenUrl", () => {
  it("proxies OEM spec URLs through the download API", () => {
    const canonical =
      "https://www.prulite.com/wp-content/uploads/2015/12/P43_Perimeter_LED_Spec.pdf";
    expect(resolveSpecSheetDisplayUrl(canonical)).toBe(canonical);
    expect(specSheetOpenUrl(canonical)).toBe(
      `/api/fixture-intake/spec-sheet-download?url=${encodeURIComponent(canonical)}`
    );
  });

  it("returns null for empty urls", () => {
    expect(specSheetOpenUrl(null)).toBeNull();
    expect(specSheetOpenUrl("")).toBeNull();
  });
});
