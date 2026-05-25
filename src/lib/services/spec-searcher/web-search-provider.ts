import type { SearchResult, WebSearchProvider } from "@/lib/services/spec-searcher/types";

/** Stub provider — plug in Tavily, SerpAPI, Bing, Google PSE, or Firecrawl. */
export class StubWebSearchProvider implements WebSearchProvider {
  readonly name = "stub";

  constructor(
    private readonly canned: Record<string, SearchResult[]> = {},
    private readonly fallback: SearchResult[] = []
  ) {}

  async searchWeb(query: string): Promise<SearchResult[]> {
    if (this.canned[query]?.length) return this.canned[query]!;
    return this.fallback;
  }
}

export function createNoOpWebSearchProvider(): WebSearchProvider {
  return new StubWebSearchProvider();
}

/**
 * TODO: wire real provider, e.g.
 * - Tavily search API
 * - SerpAPI Google Search
 * - Bing Web Search API
 * - Google Programmable Search Engine
 * - Firecrawl search endpoint
 */
export type WebSearchProviderFactory = () => WebSearchProvider;
