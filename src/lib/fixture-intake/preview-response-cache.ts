type PreviewCacheEntry = {
  createdAt: number;
  promise: Promise<Uint8Array>;
};

const DEFAULT_TTL_MS = 60 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 128;

const globalForPreviewCache = globalThis as typeof globalThis & {
  __takeoffPreviewResponseCaches?: Map<string, Map<string, PreviewCacheEntry>>;
};

export async function getCachedPreviewBytes(
  namespace: string,
  key: string,
  render: () => Promise<Uint8Array | Buffer>,
  options?: {
    maxEntries?: number;
    ttlMs?: number;
  }
): Promise<{ bytes: Uint8Array; cacheStatus: "hit" | "miss" }> {
  const cache = previewCache(namespace);
  const ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  const now = Date.now();
  const existing = cache.get(key);

  if (existing && now - existing.createdAt < ttlMs) {
    cache.delete(key);
    cache.set(key, existing);
    return { bytes: await existing.promise, cacheStatus: "hit" };
  }
  if (existing) cache.delete(key);

  evictPreviewCache(cache, options?.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const entry: PreviewCacheEntry = {
    createdAt: now,
    promise: Promise.resolve()
      .then(render)
      .then((bytes) => Uint8Array.from(bytes)),
  };
  cache.set(key, entry);

  try {
    return { bytes: await entry.promise, cacheStatus: "miss" };
  } catch (error) {
    if (cache.get(key) === entry) cache.delete(key);
    throw error;
  }
}

function previewCache(namespace: string): Map<string, PreviewCacheEntry> {
  const caches =
    globalForPreviewCache.__takeoffPreviewResponseCaches ??
    new Map<string, Map<string, PreviewCacheEntry>>();
  globalForPreviewCache.__takeoffPreviewResponseCaches = caches;

  const existing = caches.get(namespace);
  if (existing) return existing;

  const cache = new Map<string, PreviewCacheEntry>();
  caches.set(namespace, cache);
  return cache;
}

function evictPreviewCache(cache: Map<string, PreviewCacheEntry>, maxEntries: number): void {
  while (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value as string | undefined;
    if (!oldestKey) return;
    cache.delete(oldestKey);
  }
}
