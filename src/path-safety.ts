import { lstat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { errorMessage } from "./util.ts";

/**
 * True when candidate is strictly inside root (not equal to it).
 */
export function isPathWithin(candidate: string, root: string): boolean {
  const relativePath = relative(resolve(root), resolve(candidate));
  return (
    relativePath.length > 0 &&
    relativePath !== ".." &&
    !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath)
  );
}

export function findContainingRoot(candidate: string, roots: readonly string[]): string | undefined {
  let best: string | undefined;

  for (const root of roots) {
    const resolvedRoot = resolve(root);
    if (isPathWithin(candidate, resolvedRoot)) {
      if (!best || resolvedRoot.length > best.length) {
        best = resolvedRoot;
      }
    }
  }

  return best;
}

export interface TargetCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Revalidate a deletion target without following symlinks.
 *
 * The path must be inside a scanned root, every component from the root down
 * must be a real directory (or the final regular file), and the final entry
 * must be a regular file.
 */
export async function checkRegularFileInsideRoots(
  candidate: string,
  roots: readonly string[],
): Promise<TargetCheck> {
  const target = resolve(candidate);
  const root = findContainingRoot(target, roots);

  if (!root) {
    return { ok: false, reason: "path is outside the scanned roots" };
  }

  try {
    const rootStat = await lstat(root);
    if (rootStat.isSymbolicLink()) {
      return { ok: false, reason: "scanned root is a symbolic link" };
    }
    if (!rootStat.isDirectory()) {
      return { ok: false, reason: "scanned root is not a directory" };
    }

    const segments = relative(root, target).split(sep).filter(Boolean);
    let current = root;
    let finalStat = rootStat;

    for (const segment of segments) {
      current = join(current, segment);
      finalStat = await lstat(current);
      if (finalStat.isSymbolicLink()) {
        return { ok: false, reason: `symbolic link in path: ${current}` };
      }
      if (current !== target && !finalStat.isDirectory()) {
        return { ok: false, reason: `not a directory: ${current}` };
      }
    }

    if (!finalStat.isFile()) {
      return { ok: false, reason: "target is not a regular file" };
    }

    return { ok: true };
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }
}
