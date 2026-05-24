import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /** Native modules — must not be bundled by Turbopack (see @napi-rs/canvas). */
  serverExternalPackages: ["@napi-rs/canvas", "pdfjs-dist"],
  // Architectural drawing PDFs may be large (see MAX_DRAWING_PDF_BYTES in schemas/fixtureSchedule).
  experimental: {
    // Default proxy body limit is ~10MB; architectural PDFs can be much larger.
    proxyClientMaxBodySize: "100mb",
    serverActions: {
      bodySizeLimit: "100mb",
    },
  },
};

export default nextConfig;
