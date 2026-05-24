import { describe, it, expect } from "vitest";

import {
  bestSitemapMatch,
  buildFixtureQueryTokens,
  parseRobotsSitemaps,
  parseSitemapXml,
  scoreEntryAgainstFixture,
  tokenizeSitemapPath,
} from "@/lib/services/fixtureManufacturerBrandSitemap.service";
import type { BrandSitemap } from "@/lib/services/fixtureManufacturerBrandScratchpad.service";

describe("brand-sitemap parsing", () => {
  it("parses <loc> URLs from sitemap.xml", () => {
    const xml = `<?xml version="1.0"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://acme.com/product/spot</loc></url>
  <url><loc>https://acme.com/product/flood</loc></url>
  <url>  <loc>  https://acme.com/about  </loc>  </url>
</urlset>`;
    const urls = parseSitemapXml(xml);
    expect(urls).toEqual([
      "https://acme.com/product/spot",
      "https://acme.com/product/flood",
      "https://acme.com/about",
    ]);
  });

  it("parses Sitemap: directives from robots.txt (case-insensitive)", () => {
    const txt = `User-agent: *
Disallow: /admin
SITEMAP: https://acme.com/sitemap-products.xml
sitemap:https://acme.com/sitemap-blog.xml
# comment
Sitemap:   https://acme.com/sitemap-other.xml`;
    expect(parseRobotsSitemaps(txt)).toEqual([
      "https://acme.com/sitemap-products.xml",
      "https://acme.com/sitemap-blog.xml",
      "https://acme.com/sitemap-other.xml",
    ]);
  });

  it("tokenizes URL paths into matchable tokens", () => {
    expect(tokenizeSitemapPath("https://acme.com/products/cubit-pro-12w")).toEqual([
      "products",
      "cubit",
      "pro",
      "12w",
    ]);
    expect(
      tokenizeSitemapPath("https://designlightprojects.co.uk/product-ranges/light-projects/light-projects-mini-spot/")
    ).toEqual(["product", "ranges", "light", "projects", "light", "projects", "mini", "spot"]);
  });

  it("buildFixtureQueryTokens dedupes product name + model", () => {
    const tokens = buildFixtureQueryTokens({
      productName: "Cubit Pro",
      model: "Cubit-Pro 12W",
    });
    expect(tokens).toContain("cubit");
    expect(tokens).toContain("pro");
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it("scoreEntryAgainstFixture rewards token overlap and product-like paths", () => {
    const entry = {
      url: "https://acme.com/products/cubit-pro-12w",
      tokens: tokenizeSitemapPath("https://acme.com/products/cubit-pro-12w"),
    };
    const tokens = buildFixtureQueryTokens({ productName: "Cubit Pro" });
    const score = scoreEntryAgainstFixture(entry, tokens);
    // 'cubit' (5 chars) → 2 pts, 'pro' (3 chars) → 1 pt, product-like path → +1
    expect(score).toBeGreaterThanOrEqual(3);
  });

  it("scoreEntryAgainstFixture penalizes blog/news paths", () => {
    const entry = {
      url: "https://acme.com/blog/cubit-pro-launch",
      tokens: tokenizeSitemapPath("https://acme.com/blog/cubit-pro-launch"),
    };
    const tokens = buildFixtureQueryTokens({ productName: "Cubit Pro" });
    const score = scoreEntryAgainstFixture(entry, tokens);
    // 'cubit'(2) + 'pro'(1) − 2 (blog penalty) = 1
    expect(score).toBeLessThanOrEqual(1);
  });

  it("bestSitemapMatch picks the highest-scoring product page", () => {
    const sitemap: BrandSitemap = {
      fetchedAt: 0,
      source: "sitemap.xml",
      entries: [
        {
          url: "https://acme.com/products/cubit-mini-spot",
          tokens: tokenizeSitemapPath("https://acme.com/products/cubit-mini-spot"),
        },
        {
          url: "https://acme.com/products/cubit-pro-spot",
          tokens: tokenizeSitemapPath("https://acme.com/products/cubit-pro-spot"),
        },
        {
          url: "https://acme.com/blog/cubit-launch",
          tokens: tokenizeSitemapPath("https://acme.com/blog/cubit-launch"),
        },
      ],
    };
    const match = bestSitemapMatch(sitemap, { productName: "Cubit Pro Spot" });
    expect(match).not.toBeNull();
    expect(match!.entry.url).toBe("https://acme.com/products/cubit-pro-spot");
  });

  it("bestSitemapMatch returns null when no entry scores ≥ MIN_MATCH_SCORE", () => {
    const sitemap: BrandSitemap = {
      fetchedAt: 0,
      source: "sitemap.xml",
      entries: [
        {
          url: "https://acme.com/products/floodlight",
          tokens: tokenizeSitemapPath("https://acme.com/products/floodlight"),
        },
      ],
    };
    const match = bestSitemapMatch(sitemap, { productName: "Bollard 12W" });
    expect(match).toBeNull();
  });

  it("returns null gracefully when sitemap is empty", () => {
    const empty: BrandSitemap = { fetchedAt: 0, source: "none", entries: [] };
    expect(bestSitemapMatch(empty, { productName: "Anything" })).toBeNull();
  });
});
