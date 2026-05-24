import { describe, it, expect } from "vitest";

import {
  buildCandidateSlugs,
  formatUrlTemplate,
  inferUrlTemplate,
  materializeUrlTemplate,
  slugify,
} from "@/lib/services/fixtureManufacturerUrlTemplate.service";

describe("fixtureManufacturerUrlTemplate", () => {
  it("slugifies real-world product names", () => {
    expect(slugify("Cubit Pro")).toBe("cubit-pro");
    expect(slugify("LIGHT projects   Mini  Spot")).toBe("light-projects-mini-spot");
    expect(slugify("Étoile 12W")).toBe("etoile-12w");
    expect(slugify("model/4548 OEO")).toBe("model-4548-oeo");
  });

  it("infers product-page template from two Light Projects peers", () => {
    const peers = [
      "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/",
      "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-floodlight/",
    ];
    const template = inferUrlTemplate(peers);
    expect(template).not.toBeNull();
    expect(template!.origin).toBe("https://designlightprojects.co.uk");
    expect(template!.segments).toEqual([
      { kind: "literal", value: "product-ranges" },
      { kind: "literal", value: "light-projects" },
      { kind: "slug" },
    ]);
    expect(template!.slugPrefix).toBe("light-projects-");
    expect(template!.endsWithPdf).toBe(false);
  });

  it("infers spec-PDF template from three peers under /downloads/specs/", () => {
    const peers = [
      "https://acme.com/downloads/specs/acme-spot-12w.pdf",
      "https://acme.com/downloads/specs/acme-spot-24w.pdf",
      "https://acme.com/downloads/specs/acme-flood-36w.pdf",
    ];
    const template = inferUrlTemplate(peers);
    expect(template).not.toBeNull();
    expect(template!.endsWithPdf).toBe(true);
    expect(template!.slugPrefix).toBe("acme-");
    expect(formatUrlTemplate(template!)).toBe(
      "https://acme.com/downloads/specs/{slug}.pdf"
    );
  });

  it("returns null when peers share no stable path structure", () => {
    const peers = [
      "https://acme.com/products/abc",
      "https://other.com/products/abc",
    ];
    expect(inferUrlTemplate(peers)).toBeNull();
  });

  it("returns null when only one peer is provided", () => {
    expect(inferUrlTemplate(["https://acme.com/specs/foo.pdf"])).toBeNull();
  });

  it("returns null when ALL segments differ (no stable parts to anchor on)", () => {
    const peers = ["https://acme.com/foo/abc", "https://acme.com/bar/xyz"];
    expect(inferUrlTemplate(peers)).toBeNull();
  });

  it("buildCandidateSlugs honors peer-derived prefix", () => {
    const slugs = buildCandidateSlugs(
      { productName: "Spot Light", model: "SL-12" },
      { slugPrefix: "light-projects-", slugSuffix: "" }
    );
    expect(slugs).toContain("light-projects-spot-light");
    expect(slugs).toContain("light-projects-sl-12");
  });

  it("buildCandidateSlugs avoids double-prefixing", () => {
    const slugs = buildCandidateSlugs(
      { productName: "Light Projects Spot Big" },
      { slugPrefix: "light-projects-", slugSuffix: "" }
    );
    expect(slugs).toContain("light-projects-spot-big");
    expect(slugs.filter((s) => s.startsWith("light-projects-light-projects"))).toEqual([]);
  });

  it("materializes Light Projects spot URL by substituting fixture slug", () => {
    const peers = [
      "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/",
      "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-floodlight/",
    ];
    const template = inferUrlTemplate(peers)!;
    const candidates = materializeUrlTemplate(template, {
      productName: "Spot Big",
      model: "4548 OEO",
    });
    expect(candidates).toContain(
      "https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-spot-big/"
    );
  });

  it("materializes PDF candidate from spec template", () => {
    const peers = [
      "https://acme.com/downloads/specs/acme-spot-12w.pdf",
      "https://acme.com/downloads/specs/acme-flood-36w.pdf",
    ];
    const template = inferUrlTemplate(peers)!;
    const candidates = materializeUrlTemplate(template, {
      productName: "Bollard",
      model: "B-100",
    });
    expect(candidates.some((u) => u.endsWith("/acme-bollard.pdf"))).toBe(true);
    expect(candidates.every((u) => u.startsWith("https://acme.com/downloads/specs/"))).toBe(true);
  });

  it("dedupes candidate URLs", () => {
    const peers = [
      "https://acme.com/specs/foo.pdf",
      "https://acme.com/specs/bar.pdf",
    ];
    const template = inferUrlTemplate(peers)!;
    const candidates = materializeUrlTemplate(template, {
      productName: "Same Same",
      model: "Same Same",
    });
    const unique = new Set(candidates);
    expect(unique.size).toBe(candidates.length);
  });
});
