export interface FileRecord {
  /** Absolute path to the regular file. */
  path: string;
  /** Scanned root this file was discovered under. */
  root: string;
  size: number;
  dev: number;
  ino: number;
  mtimeMs: number;
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  /** All files in the group, sorted by path. The keeper is always first. */
  files: FileRecord[];
  keeper: FileRecord;
  duplicates: FileRecord[];
  wastedBytes: number;
}

export interface ScanIssue {
  path: string;
  message: string;
}

export interface ScanStats {
  filesScanned: number;
  candidates: number;
  groups: number;
  bytesWasted: number;
  /** Hash cache hits/misses; only present when a cache was used. */
  cacheHits?: number;
  cacheMisses?: number;
}

export interface ScanResult {
  roots: string[];
  groups: DuplicateGroup[];
  stats: ScanStats;
  issues: ScanIssue[];
}

export type DeletionStatus = "deleted" | "would-delete" | "skipped" | "error";

export interface DeletionAction {
  path: string;
  keeper: string;
  hash: string;
  size: number;
  status: DeletionStatus;
  reason?: string;
}

export interface DeletionResult {
  actions: DeletionAction[];
  deletedFiles: number;
  wouldDeleteFiles: number;
  bytesFreed: number;
  bytesWouldFree: number;
  errors: number;
  skipped: number;
}
