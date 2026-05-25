import type { SpecSearcherCache } from "@/lib/services/spec-searcher/types";

export class InMemorySpecSearcherCache implements SpecSearcherCache {
  private manufacturerDomains = new Map<string, string>();
  private specSheetUrls = new Map<string, string>();

  async getManufacturerDomain(manufacturer: string): Promise<string | null | undefined> {
    return this.manufacturerDomains.get(manufacturer.toLowerCase()) ?? undefined;
  }

  async setManufacturerDomain(manufacturer: string, domain: string): Promise<void> {
    this.manufacturerDomains.set(manufacturer.toLowerCase(), domain);
  }

  async getSpecSheetUrl(key: string): Promise<string | null | undefined> {
    return this.specSheetUrls.get(key) ?? undefined;
  }

  async setSpecSheetUrl(key: string, url: string): Promise<void> {
    this.specSheetUrls.set(key, url);
  }
}
