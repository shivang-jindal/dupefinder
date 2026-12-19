import { lstat, readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { isExcluded, matchesGlobs } from "./glob.ts";
import { cacheKey, loadHashCache, saveHashCache } from "./hash-cache.ts";
import { sha256File } from "./hash.ts";
import type { DuplicateGroup, FileRecord, ScanIssue, ScanResult } from "./types.ts";
import { compareStrings, errorMessage, toPosixPath } from "./util.ts";

export interface ScanOptions {
  roots: readonly string[];
  minSize?: number;
  excludes?: readonly string[];
  /** When set, only files matching one of these globs are scanned. */
  only?: readonly string[];
  /** Reuse and update SHA-256 hashes of unchanged files through this file. */
  cacheFile?: string;
}

function pathIdentity(value: string): string {
  const resolved = resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export async function scanDirectories(options: ScanOptions): Promise<ScanResult> {
  const roots: string[] = [];
  const rootIdentities = new Set<string>();
  for (const root of options.roots) {
    const resolved = resolve(root);
    const identity = pathIdentity(resolved);
    if (!rootIdentities.has(identity)) {
      rootIdentities.add(identity);
      roots.push(resolved);
    }
  }

  if (roots.length === 0) {
    throw new Error("at least one directory is required");
  }

  const minSize = options.minSize ?? 0;
  const excludes = options.excludes ?? [];
  const only = options.only ?? [];
  const cache = options.cacheFile !== undefined ? loadHashCache(options.cacheFile) : undefined;
  const cacheFileIdentity =
    options.cacheFile !== undefined ? pathIdentity(resolve(options.cacheFile)) : undefined;
  const files: FileRecord[] = [];
  const issues: ScanIssue[] = [];
  const seenFiles = new Set<string>();

  const walk = async (directory: string, root: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      issues.push({
        path: directory,
        message: `cannot read directory: ${errorMessage(error)}`,
      });
      return;
    }

    entries.sort((a, b) => compareStrings(a.name, b.name));

    for (const entry of entries) {
      const fullPath = resolve(join(directory, entry.name));
      const relativePath = toPosixPath(relative(root, fullPath));

      if (isExcluded(relativePath, excludes)) continue;
      if (entry.isSymbolicLink()) continue;

      if (entry.isDirectory()) {
        await walk(fullPath, root);
        continue;
      }

      if (!entry.isFile()) continue;

      // The cache file may live inside a scanned root; it is never a candidate.
      if (cacheFileIdentity !== undefined && pathIdentity(fullPath) === cacheFileIdentity) continue;
      if (only.length > 0 && !matchesGlobs(relativePath, only)) continue;

      let stat;
      try {
        stat = await lstat(fullPath);
      } catch (error) {
        issues.push({ path: fullPath, message: `cannot stat file: ${errorMessage(error)}` });
        continue;
      }

      // Re-check after the lstat: a directory entry can change between calls.
      if (stat.isSymbolicLink() || !stat.isFile()) continue;
      if (stat.size < minSize) continue;

      const identity = pathIdentity(fullPath);
      if (seenFiles.has(identity)) continue;
      seenFiles.add(identity);

      files.push({
        path: fullPath,
        root,
        size: stat.size,
        dev: stat.dev,
        ino: stat.ino,
        mtimeMs: stat.mtimeMs,
      });
    }
  };

  for (const root of roots) {
    let rootStat;
    try {
      rootStat = await lstat(root);
    } catch (error) {
      throw new Error(`cannot scan ${root}: ${errorMessage(error)}`);
    }

    if (rootStat.isSymbolicLink()) {
      throw new Error(`cannot scan ${root}: root is a symbolic link; pass the real directory path`);
    }
    if (!rootStat.isDirectory()) {
      throw new Error(`cannot scan ${root}: not a directory`);
    }

    await walk(root, root);
  }

  files.sort((a, b) => compareStrings(a.path, b.path));

  const sizeGroups = new Map<number, FileRecord[]>();
  for (const file of files) {
    const group = sizeGroups.get(file.size);
    if (group) {
      group.push(file);
    } else {
      sizeGroups.set(file.size, [file]);
    }
  }

  let candidates = 0;
  for (const group of sizeGroups.values()) {
    if (group.length > 1) {
      candidates += group.length;
    }
  }

  const groups: DuplicateGroup[] = [];

  for (const [size, sizeGroup] of sizeGroups) {
    // A unique size cannot have a duplicate: skip it without reading contents.
    if (sizeGroup.length < 2) continue;

    const byHash = new Map<string, FileRecord[]>();

    for (const file of sizeGroup) {
      try {
        const key = cache !== undefined ? cacheKey(file.path, file.size, file.mtimeMs) : "";
        let hash = cache?.entries.get(key);
        if (hash !== undefined && cache !== undefined) {
          cache.hits += 1;
        } else {
          hash = await sha256File(file.path);
          if (cache !== undefined) {
            cache.misses += 1;
            cache.entries.set(key, hash);
          }
        }
        const matching = byHash.get(hash);
        if (matching) {
          matching.push(file);
        } else {
          byHash.set(hash, [file]);
        }
      } catch (error) {
        issues.push({ path: file.path, message: `cannot hash file: ${errorMessage(error)}` });
      }
    }

    for (const [hash, matching] of byHash) {
      if (matching.length < 2) continue;
      matching.sort((a, b) => compareStrings(a.path, b.path));
      const keeper = matching[0];
      const duplicates = matching.slice(1);
      groups.push({
        hash,
        size,
        files: matching,
        keeper,
        duplicates,
        wastedBytes: size * duplicates.length,
      });
    }
  }

  groups.sort(
    (a, b) => compareStrings(a.keeper.path, b.keeper.path) || compareStrings(a.hash, b.hash),
  );

  let bytesWasted = 0;
  for (const group of groups) {
    bytesWasted += group.wastedBytes;
  }

  if (options.cacheFile !== undefined && cache !== undefined) {
    saveHashCache(options.cacheFile, cache);
  }

  return {
    roots,
    groups,
    stats: {
      filesScanned: files.length,
      candidates,
      groups: groups.length,
      bytesWasted,
      ...(cache !== undefined ? { cacheHits: cache.hits, cacheMisses: cache.misses } : {}),
    },
    issues,
  };
}
