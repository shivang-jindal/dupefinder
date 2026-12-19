import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * A persistent cache of SHA-256 digests keyed by path, size and mtime.
 *
 * A cache entry is only trusted when all three match, so a file that was
 * edited, truncated or replaced is hashed again. The cache is an
 * optimisation, never a source of truth: a corrupt file is treated as empty
 * and --delete re-hashes both keeper and target before removing anything.
 */
export interface HashCache {
  entries: Map<string, string>;
  hits: number;
  misses: number;
}

const CACHE_VERSION = 1;

export function emptyHashCache(): HashCache {
  return { entries: new Map(), hits: 0, misses: 0 };
}

/** Stable cache key for a file: absolute path, size and mtime. */
export function cacheKey(filePath: string, size: number, mtimeMs: number): string {
  const resolved = resolve(filePath);
  const identity = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  return `${identity}|${size}|${mtimeMs}`;
}

/** Load a cache file; a missing or corrupt file yields an empty cache. */
export function loadHashCache(file: string): HashCache {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return emptyHashCache();
  }

  try {
    const parsed = JSON.parse(raw) as { version?: unknown; entries?: unknown };
    if (parsed.version !== CACHE_VERSION || typeof parsed.entries !== "object" || parsed.entries === null) {
      return emptyHashCache();
    }
    const entries = new Map<string, string>();
    for (const [key, value] of Object.entries(parsed.entries as Record<string, unknown>)) {
      if (typeof value === "string") entries.set(key, value);
    }
    return { entries, hits: 0, misses: 0 };
  } catch {
    return emptyHashCache();
  }
}

/** Write the cache atomically (temp file, then rename). */
export function saveHashCache(file: string, cache: HashCache): void {
  mkdirSync(dirname(file), { recursive: true });
  const payload = { version: CACHE_VERSION, entries: Object.fromEntries(cache.entries) };
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(payload)}\n`, "utf8");
  renameSync(temp, file);
}
