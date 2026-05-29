import {
  assertUrlSafeForFetch,
  fetchDocumentWithCap,
  isLikelySpecDocumentUrl,
  isManufacturerHtmlErrorPage,
  safeHttpsUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  captureManufacturerProductPageScreenshot,
} from "@/lib/services/fixtureManufacturerHeadlessBrowse.service";
import { renderPdfPageFromBytes } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";

export async function renderProductPagePreviewPng(input: {
  url: string;
  size?: "default" | "large";
}): Promise<Buffer> {
  const safe = safeHttpsUrl(input.url);
  if (!safe) {
    throw new Error("Invalid product page url.");
  }

  const parsed = new URL(safe);
  assertUrlSafeForFetch(parsed);

  if (isLikelySpecDocumentUrl(safe)) {
    throw new Error(
      "This URL is a spec sheet PDF, not a product page. Rerun OEM spec search for an identity-valid spec sheet."
    );
  }

  const renderOptions =
    input.size === "large"
      ? { maxPixelWidth: 1600, dpi: 150 }
      : { maxPixelWidth: 960, dpi: 120 };

  const fetched = await fetchDocumentWithCap(safe);
  if (fetched.kind === "html" && isManufacturerHtmlErrorPage(fetched.html, {})) {
    throw new Error("Product page URL resolves to a not-found error page.");
  }
  if (fetched.kind === "pdf") {
    const png = await renderPdfPageFromBytes(
      Uint8Array.from(fetched.bytes),
      1,
      renderOptions
    );
    return png;
  }

  // Screenshot the product HTML page only — do not substitute the first Downloads
  // PDF (often a sibling-family spec sheet, e.g. FLC230 when the schedule is FLC220).
  const viewportWidth = input.size === "large" ? 1600 : 1200;
  const viewportHeight = input.size === "large" ? 1000 : 800;
  const screenshot = await captureManufacturerProductPageScreenshot({
    url: safe,
    viewportWidth,
    viewportHeight,
  });
  if (!screenshot) {
    throw new Error(
      "Could not capture product page preview. Headless browser may be unavailable."
    );
  }
  return screenshot;
}
