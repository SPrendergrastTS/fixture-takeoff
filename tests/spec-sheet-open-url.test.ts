import { describe, expect, it } from "vitest";

import { resolveSpecSheetDisplayUrl, specSheetOpenUrl } from "@/lib/services/spec-searcher/order-code-builder";

describe("specSheetOpenUrl", () => {
  it("proxies OEM spec URLs through the download API", () => {
    const canonical =
      "https://www.prulite.com/wp-content/uploads/2015/12/P43_Perimeter_LED_Spec.pdf";
    expect(resolveSpecSheetDisplayUrl(canonical)).toBe(canonical);
    const openUrl = specSheetOpenUrl(canonical);
    const parsed = new URL(openUrl!, "http://takeoff.local");
    expect(parsed.pathname).toBe("/pdf-viewer");
    expect(parsed.searchParams.get("src")).toBe(
      `/api/fixture-intake/spec-sheet-download?url=${encodeURIComponent(canonical)}`
    );
  });

  it("passes evidence page without computed highlight terms", () => {
    const openUrl = specSheetOpenUrl("/api/fixture-intake/fixtures/fx/files/spec", {
      pageNumber: 4,
      returnTo: "/?documentId=doc-1",
    });
    const parsed = new URL(openUrl!, "http://takeoff.local");
    expect(parsed.searchParams.get("page")).toBe("4");
    expect(parsed.searchParams.getAll("term")).toEqual([]);
    expect(parsed.searchParams.get("returnTo")).toBe("/?documentId=doc-1");
  });

  it("returns null for empty urls", () => {
    expect(specSheetOpenUrl(null)).toBeNull();
    expect(specSheetOpenUrl("")).toBeNull();
  });
});
