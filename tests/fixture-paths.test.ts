import { describe, expect, it } from "vitest";

import {
  encodeFixtureIdForUrl,
  sanitizeFixtureIdForStorage,
  slugForFixtureIdPart,
} from "@/lib/fixture-intake/fixture-paths";

describe("fixture-paths", () => {
  it("encodes slash-containing fixture ids for URL segments", () => {
    expect(encodeFixtureIdForUrl("L16-N/A-2kks2s")).toBe("L16-N%2FA-2kks2s");
  });

  it("sanitizes slash-containing ids for flat storage directories", () => {
    expect(sanitizeFixtureIdForStorage("L16-N/A-2kks2s")).toBe("L16-N_A-2kks2s");
  });

  it("slugifies model numbers with slashes", () => {
    expect(slugForFixtureIdPart("N/A")).toBe("N-A");
  });
});
