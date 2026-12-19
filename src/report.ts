import type { DeletionResult, ScanResult } from "./types.ts";
import { VERSION } from "./version.ts";

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"] as const;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return `${bytes} B`;
  if (bytes < 1024) return `${bytes} B`;

  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }

  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  let text = value.toFixed(digits);
  // Rounding can reach 1024 (1023.9 KB -> "1024 KB"); carry into the next unit.
  if (Number(text) >= 1024 && unit < BYTE_UNITS.length - 1) {
    unit += 1;
    text = (Number(text) / 1024).toFixed(0);
  }
  if (text.includes(".")) {
    text = text.replace(/0+$/, "").replace(/\.$/, "");
  }
  return `${text} ${BYTE_UNITS[unit]}`;
}

function duplicateFileCount(scan: ScanResult): number {
  let count = 0;
  for (const group of scan.groups) {
    count += group.duplicates.length;
  }
  return count;
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 12)}...`;
}

export function buildJsonReport(scan: ScanResult, deletion?: DeletionResult): object {
  return {
    tool: "dupefinder",
    version: VERSION,
    roots: scan.roots,
    mode: deletion ? "delete" : "dry-run",
    summary: {
      filesScanned: scan.stats.filesScanned,
      candidates: scan.stats.candidates,
      groups: scan.stats.groups,
      duplicateFiles: duplicateFileCount(scan),
      bytesWasted: scan.stats.bytesWasted,
      bytesWastedHuman: formatBytes(scan.stats.bytesWasted),
      ...(scan.stats.cacheHits !== undefined
        ? { cacheHits: scan.stats.cacheHits, cacheMisses: scan.stats.cacheMisses }
        : {}),
    },
    groups: scan.groups.map((group) => ({
      hash: group.hash,
      size: group.size,
      keeper: group.keeper.path,
      files: group.files.map((file) => file.path),
      duplicates: group.duplicates.map((file) => file.path),
      wastedBytes: group.wastedBytes,
    })),
    ...(deletion
      ? {
          deletion: {
            deletedFiles: deletion.deletedFiles,
            wouldDeleteFiles: deletion.wouldDeleteFiles,
            bytesFreed: deletion.bytesFreed,
            bytesWouldFree: deletion.bytesWouldFree,
            errors: deletion.errors,
            skipped: deletion.skipped,
            actions: deletion.actions,
          },
        }
      : {}),
    issues: scan.issues,
  };
}

export interface HumanReportOptions {
  report: boolean;
}

export function renderHumanReport(
  scan: ScanResult,
  deletion: DeletionResult | undefined,
  options: HumanReportOptions,
): string {
  const lines: string[] = [];
  const actions = new Map(deletion?.actions.map((action) => [action.path, action]) ?? []);

  if (options.report) {
    lines.push(`dupefinder ${VERSION}`);
    lines.push("");
    lines.push("Roots:");
    for (const root of scan.roots) {
      lines.push(`  ${root}`);
    }
  }

  if (scan.groups.length === 0) {
    if (lines.length > 0) lines.push("");
    lines.push("No duplicate files found.");
  } else {
    if (lines.length > 0) lines.push("");
    lines.push(`${scan.groups.length} duplicate group${scan.groups.length === 1 ? "" : "s"}:`);

    scan.groups.forEach((group, index) => {
      lines.push("");
      lines.push(`Group ${index + 1}: ${group.files.length} files, ${formatBytes(group.size)} each`);
      lines.push(`  sha256  ${options.report ? group.hash : shortHash(group.hash)}`);
      lines.push(`  keep    ${group.keeper.path}`);

      for (const duplicate of group.duplicates) {
        const action = actions.get(duplicate.path);
        let label = "would remove";
        if (action?.status === "deleted") label = "removed";
        else if (action?.status === "error" || action?.status === "skipped") label = "kept";
        else if (action?.status === "would-delete") label = "would remove";

        const reason = action?.reason ? ` (${action.reason})` : "";
        lines.push(`  ${label.padEnd(12)} ${duplicate.path}${reason}`);
      }
    });
  }

  if (deletion) {
    lines.push("");
    if (deletion.deletedFiles > 0) {
      lines.push(
        `Deleted ${deletion.deletedFiles} file${deletion.deletedFiles === 1 ? "" : "s"}, freeing ${formatBytes(deletion.bytesFreed)}.`,
      );
    } else if (deletion.actions.length === 0) {
      lines.push("Nothing to delete.");
    }
    if (deletion.errors > 0) {
      lines.push(`${deletion.errors} deletion error${deletion.errors === 1 ? "" : "s"}.`);
    }
    if (deletion.skipped > 0) {
      lines.push(`${deletion.skipped} unsafe target${deletion.skipped === 1 ? "" : "s"} skipped.`);
    }
  } else if (scan.groups.length > 0) {
    lines.push("");
    lines.push("Dry run: no files were deleted. Pass --delete --yes to remove duplicates.");
  }

  if (scan.issues.length > 0) {
    lines.push("");
    lines.push(`Issues (${scan.issues.length}):`);
    for (const issue of scan.issues) {
      lines.push(`  ${issue.path}: ${issue.message}`);
    }
  }

  lines.push("");
  if (options.report) {
    lines.push("Report");
    lines.push(`  Files scanned:     ${scan.stats.filesScanned}`);
    lines.push(`  Hash candidates:   ${scan.stats.candidates}`);
    lines.push(`  Duplicate groups:  ${scan.stats.groups}`);
    lines.push(`  Duplicate files:   ${duplicateFileCount(scan)}`);
    lines.push(
      `  Bytes wasted:      ${scan.stats.bytesWasted} (${formatBytes(scan.stats.bytesWasted)})`,
    );
    if (scan.stats.cacheHits !== undefined) {
      lines.push(`  Cache:             ${scan.stats.cacheHits} hits, ${scan.stats.cacheMisses ?? 0} misses`);
    }
  } else {
    lines.push(
      `Summary: ${scan.stats.filesScanned} files scanned, ${scan.stats.candidates} hash candidates, ${scan.stats.groups} duplicate groups, ${formatBytes(scan.stats.bytesWasted)} wasted.`,
    );
  }

  return lines.join("\n");
}
