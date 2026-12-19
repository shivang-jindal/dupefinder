import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { makeTempDir, writeFiles } from "../test-support/helpers.ts";

const CLI_PATH = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

interface CliRun {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(cwd: string, ...args: string[]): CliRun {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 30_000,
  });
}

test("CLI --help exits zero and prints usage", () => {
  const result = runCli(process.cwd(), "--help");
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /--delete/);
});

test("CLI with no directory exits 2", () => {
  const result = runCli(process.cwd());
  assert.equal(result.status, 2);
  assert.match(result.stderr, /at least one directory/);
});

test("CLI rejects an invalid --min-size", () => {
  const result = runCli(process.cwd(), "--min-size", "nope", ".");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /non-negative integer/);
});

test("CLI --json emits a structured report", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "a.txt": "same",
    "b.txt": "same",
    "unique.txt": "different",
  });

  const result = runCli(directory, "--json", ".");
  assert.equal(result.status, 0, result.stderr);

  const report = JSON.parse(result.stdout) as {
    tool: string;
    mode: string;
    summary: {
      filesScanned: number;
      candidates: number;
      groups: number;
      duplicateFiles: number;
      bytesWasted: number;
      bytesWastedHuman: string;
    };
    groups: Array<{ keeper: string; duplicates: string[] }>;
    issues: unknown[];
  };

  assert.equal(report.tool, "dupefinder");
  assert.equal(report.mode, "dry-run");
  assert.deepEqual(report.summary, {
    filesScanned: 3,
    candidates: 2,
    groups: 1,
    duplicateFiles: 1,
    bytesWasted: 4,
    bytesWastedHuman: "4 B",
  });
  assert.equal(report.groups.length, 1);
  assert.equal(report.groups[0]?.keeper, join(directory, "a.txt"));
  assert.deepEqual(report.groups[0]?.duplicates, [join(directory, "b.txt")]);
  assert.deepEqual(report.issues, []);
});

test("CLI --report prints wasted space in a human summary", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });

  const result = runCli(directory, "--report", ".");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Report/);
  assert.match(result.stdout, /Bytes wasted:\s+4 \(4 B\)/);
  assert.match(result.stdout, /keep/);
});

test("CLI defaults to a dry run and leaves files alone", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });

  const result = runCli(directory, ".");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Dry run/);
  assert.equal(existsSync(join(directory, "a.txt")), true);
  assert.equal(existsSync(join(directory, "b.txt")), true);
});

test("CLI --delete without --yes exits 2 and deletes nothing", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });

  const result = runCli(directory, "--delete", ".");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /requires --yes/);
  assert.equal(existsSync(join(directory, "a.txt")), true);
  assert.equal(existsSync(join(directory, "b.txt")), true);
});

test("CLI --delete --yes removes duplicates and keeps the first", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });

  const result = runCli(directory, "--delete", "--yes", ".");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Deleted 1 file/);
  assert.equal(existsSync(join(directory, "a.txt")), true);
  assert.equal(existsSync(join(directory, "b.txt")), false);
});

test("CLI applies --min-size and repeatable --exclude", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "small-a.txt": "x",
    "small-b.txt": "x",
    "big-a.txt": "0123456789",
    "big-b.txt": "0123456789",
    "skip-a.log": "same",
    "skip-b.log": "same",
  });

  const result = runCli(directory, "--json", "--min-size", "5", "--exclude", "*.log", ".");
  assert.equal(result.status, 0, result.stderr);

  const report = JSON.parse(result.stdout) as {
    summary: { filesScanned: number; candidates: number; groups: number; bytesWasted: number };
    groups: Array<{ size: number }>;
  };
  assert.equal(report.summary.filesScanned, 2);
  assert.equal(report.summary.candidates, 2);
  assert.equal(report.summary.groups, 1);
  assert.equal(report.summary.bytesWasted, 10);
  assert.equal(report.groups[0]?.size, 10);
});

test("CLI --json --delete reports the deletion outcome", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });

  const result = runCli(directory, "--json", "--delete", "--yes", ".");
  assert.equal(result.status, 0, result.stderr);

  const report = JSON.parse(result.stdout) as {
    mode: string;
    deletion: { deletedFiles: number; bytesFreed: number };
  };
  assert.equal(report.mode, "delete");
  assert.equal(report.deletion.deletedFiles, 1);
  assert.equal(report.deletion.bytesFreed, 4);
});

test("CLI --only and --cache work together", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same", "c.md": "same" });
  const cacheFile = join(directory, "cache.json");

  const result = runCli(directory, "--json", "--only", "*.txt", "--cache", cacheFile, ".");
  assert.equal(result.status, 0, result.stderr);

  const report = JSON.parse(result.stdout) as {
    summary: { filesScanned: number; cacheHits: number; cacheMisses: number };
  };
  assert.equal(report.summary.filesScanned, 2);
  assert.equal(report.summary.cacheHits, 0);
  assert.equal(report.summary.cacheMisses, 2);
  assert.equal(existsSync(cacheFile), true);
});
