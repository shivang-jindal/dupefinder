import { unlink } from "node:fs/promises";
import { sha256File } from "./hash.ts";
import { checkRegularFileInsideRoots } from "./path-safety.ts";
import type { DeletionAction, DeletionResult, DuplicateGroup } from "./types.ts";
import { compareStrings, errorMessage } from "./util.ts";

export interface DeleteOptions {
  groups: readonly DuplicateGroup[];
  roots: readonly string[];
  dryRun: boolean;
}

export async function removeDuplicates(options: DeleteOptions): Promise<DeletionResult> {
  const actions: DeletionAction[] = [];
  let deletedFiles = 0;
  let wouldDeleteFiles = 0;
  let bytesFreed = 0;
  let bytesWouldFree = 0;
  let errors = 0;
  let skipped = 0;

  for (const group of options.groups) {
    const byPath = new Map<string, (typeof group.files)[number]>();
    for (const file of group.files) {
      byPath.set(file.path, file);
    }

    const files = [...byPath.values()].sort((a, b) => compareStrings(a.path, b.path));
    if (files.length < 2) continue;

    const keeper = files[0];
    const keeperCheck = await checkRegularFileInsideRoots(keeper.path, options.roots);

    const skipGroup = (reason: string): void => {
      for (const duplicate of files.slice(1)) {
        skipped++;
        actions.push({
          path: duplicate.path,
          keeper: keeper.path,
          hash: group.hash,
          size: duplicate.size,
          status: "skipped",
          reason,
        });
      }
    };

    if (!keeperCheck.ok) {
      skipGroup(`keeper cannot be used: ${keeperCheck.reason ?? "unknown reason"}`);
      continue;
    }

    let keeperHash: string;
    try {
      keeperHash = await sha256File(keeper.path);
    } catch (error) {
      skipGroup(`keeper cannot be hashed: ${errorMessage(error)}`);
      continue;
    }

    if (keeperHash !== group.hash) {
      skipGroup("keeper content changed since the scan");
      continue;
    }

    for (const duplicate of files.slice(1)) {
      const base = {
        path: duplicate.path,
        keeper: keeper.path,
        hash: group.hash,
        size: duplicate.size,
      } as const;

      if (duplicate.path === keeper.path) continue;

      const targetCheck = await checkRegularFileInsideRoots(duplicate.path, options.roots);
      if (!targetCheck.ok) {
        skipped++;
        actions.push({
          ...base,
          status: "skipped",
          reason: targetCheck.reason ?? "unsafe target",
        });
        continue;
      }

      let targetHash: string;
      try {
        targetHash = await sha256File(duplicate.path);
      } catch (error) {
        errors++;
        actions.push({
          ...base,
          status: "error",
          reason: `cannot hash target: ${errorMessage(error)}`,
        });
        continue;
      }

      if (targetHash !== keeperHash) {
        skipped++;
        actions.push({
          ...base,
          status: "skipped",
          reason: "content changed since the scan; keeper and target no longer match",
        });
        continue;
      }

      if (options.dryRun) {
        wouldDeleteFiles++;
        bytesWouldFree += duplicate.size;
        actions.push({ ...base, status: "would-delete" });
        continue;
      }

      // Last cheap check before unlinking. Node cannot offer a fully atomic
      // "unlink only this inode if it is still a regular file" operation.
      const finalCheck = await checkRegularFileInsideRoots(duplicate.path, options.roots);
      if (!finalCheck.ok) {
        skipped++;
        actions.push({
          ...base,
          status: "skipped",
          reason: finalCheck.reason ?? "target changed before deletion",
        });
        continue;
      }

      try {
        await unlink(duplicate.path);
        deletedFiles++;
        bytesFreed += duplicate.size;
        actions.push({ ...base, status: "deleted" });
      } catch (error) {
        errors++;
        actions.push({
          ...base,
          status: "error",
          reason: `cannot delete: ${errorMessage(error)}`,
        });
      }
    }
  }

  return {
    actions,
    deletedFiles,
    wouldDeleteFiles,
    bytesFreed,
    bytesWouldFree,
    errors,
    skipped,
  };
}
