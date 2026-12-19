import assert from "node:assert/strict";
import { existsSync, lstatSync, statSync } from "node:fs";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { removeDuplicates } from "../src/delete.ts";
import { scanDirectories } from "../src/scan.ts";
import { makeTempDir, writeFiles } from "../test-support/helpers.ts";

async function tryCreateSymlink(target: string, linkPath: string): Promise<boolean> {
  try {
    await symlink(target, linkPath, "file");
    return true;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "EPERM" || code === "EACCES" || code === "UNKNOWN") {
      return false;
    }
    throw error;
  }
}

test("dry run reports removals without deleting anything", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const scan = await scanDirectories({ roots: [directory] });

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: true,
  });

  assert.equal(result.deletedFiles, 0);
  assert.equal(result.wouldDeleteFiles, 1);
  assert.equal(result.bytesWouldFree, 4);
  assert.equal(result.actions[0]?.status, "would-delete");
  assert.equal(existsSync(join(directory, "a.txt")), true);
  assert.equal(existsSync(join(directory, "b.txt")), true);
});

test("deletes duplicates and keeps the first sorted path", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const scan = await scanDirectories({ roots: [directory] });

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 1);
  assert.equal(result.bytesFreed, 4);
  assert.equal(result.errors, 0);
  assert.equal(result.actions[0]?.status, "deleted");
  assert.equal(result.actions[0]?.keeper, join(directory, "a.txt"));
  assert.equal(existsSync(join(directory, "a.txt")), true);
  assert.equal(existsSync(join(directory, "b.txt")), false);
});

test("a group of three keeps one file and deletes two", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "a.bin": "12345",
    "b.bin": "12345",
    "c.bin": "12345",
  });
  const scan = await scanDirectories({ roots: [directory] });

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 2);
  assert.equal(result.bytesFreed, 10);
  assert.equal(existsSync(join(directory, "a.bin")), true);
  assert.equal(existsSync(join(directory, "b.bin")), false);
  assert.equal(existsSync(join(directory, "c.bin")), false);
});

test("refuses a duplicate outside the scanned roots", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "keep/a.txt": "same",
    "other/b.txt": "same",
  });
  const scan = await scanDirectories({ roots: [directory] });

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: [join(directory, "keep")],
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 0);
  assert.equal(result.skipped, 1);
  assert.match(result.actions[0]?.reason ?? "", /outside the scanned roots/);
  assert.equal(existsSync(join(directory, "other/b.txt")), true);
});

test("does not delete anything when the keeper is missing", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const scan = await scanDirectories({ roots: [directory] });
  await rm(join(directory, "a.txt"));

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 0);
  assert.equal(result.skipped, 1);
  assert.match(result.actions[0]?.reason ?? "", /keeper cannot be used/);
  assert.equal(existsSync(join(directory, "b.txt")), true);
});

test("does not delete anything when the keeper content changed", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const scan = await scanDirectories({ roots: [directory] });
  await writeFile(join(directory, "a.txt"), "diff");

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 0);
  assert.equal(result.skipped, 1);
  assert.match(result.actions[0]?.reason ?? "", /keeper content changed/);
  assert.equal(existsSync(join(directory, "b.txt")), true);
});

test("does not delete a target whose content changed", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const scan = await scanDirectories({ roots: [directory] });
  await writeFile(join(directory, "b.txt"), "diff");

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 0);
  assert.equal(result.skipped, 1);
  assert.match(result.actions[0]?.reason ?? "", /content changed/);
  assert.equal(existsSync(join(directory, "b.txt")), true);
});

test("does not delete a target replaced by a directory", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const scan = await scanDirectories({ roots: [directory] });
  await rm(join(directory, "b.txt"));
  await mkdir(join(directory, "b.txt"));

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 0);
  assert.equal(result.skipped, 1);
  assert.equal(statSync(join(directory, "b.txt")).isDirectory(), true);
});

test("does not follow a symlink swapped in after the scan", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const scan = await scanDirectories({ roots: [directory] });
  await rm(join(directory, "b.txt"));

  const created = await tryCreateSymlink(join(directory, "a.txt"), join(directory, "b.txt"));
  if (!created) {
    t.skip("symlink creation is not permitted on this platform");
    return;
  }

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 0);
  assert.equal(result.skipped, 1);
  assert.equal(lstatSync(join(directory, "b.txt")).isSymbolicLink(), true);
});

test("no groups means no actions", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "only.txt": "unique" });
  const scan = await scanDirectories({ roots: [directory] });

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.deepEqual(result.actions, []);
  assert.equal(result.deletedFiles, 0);
  assert.equal(result.errors, 0);
  assert.equal(result.skipped, 0);
});

test("multiple groups accumulate freed bytes", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "a1.txt": "11111",
    "a2.txt": "11111",
    "b1.txt": "22222",
    "b2.txt": "22222",
  });
  const scan = await scanDirectories({ roots: [directory] });
  assert.equal(scan.groups.length, 2);

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: false,
  });

  assert.equal(result.deletedFiles, 2);
  assert.equal(result.bytesFreed, 10);
});

test("dry run with three copies reports two removals", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "a.bin": "12345",
    "b.bin": "12345",
    "c.bin": "12345",
  });
  const scan = await scanDirectories({ roots: [directory] });

  const result = await removeDuplicates({
    groups: scan.groups,
    roots: scan.roots,
    dryRun: true,
  });

  assert.equal(result.wouldDeleteFiles, 2);
  assert.equal(result.bytesWouldFree, 10);
  assert.equal(result.deletedFiles, 0);
});
