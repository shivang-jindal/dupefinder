import assert from "node:assert/strict";
import { symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import test from "node:test";
import { scanDirectories } from "../src/scan.ts";
import { makeTempDir, writeFiles } from "../test-support/helpers.ts";

async function tryCreateSymlink(target: string, linkPath: string, type: "file" | "dir" | "junction"): Promise<boolean> {
  try {
    await symlink(target, linkPath, type);
    return true;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "EPERM" || code === "EACCES" || code === "UNKNOWN") {
      return false;
    }
    throw error;
  }
}

test("finds duplicates and keeps the first path in sorted order", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "b.txt": "same",
    "a.txt": "same",
    "unique.txt": "different",
  });

  const result = await scanDirectories({ roots: [directory] });
  assert.equal(result.groups.length, 1);

  const group = result.groups[0];
  assert.ok(group);
  assert.deepEqual(group.files.map((file) => basename(file.path)), ["a.txt", "b.txt"]);
  assert.equal(group.keeper.path, join(directory, "a.txt"));
  assert.deepEqual(group.duplicates.map((file) => basename(file.path)), ["b.txt"]);
  assert.equal(group.wastedBytes, 4);
  assert.deepEqual(result.stats, {
    filesScanned: 3,
    candidates: 2,
    groups: 1,
    bytesWasted: 4,
  });
});

test("same-size files with different content are not duplicates", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "abcd", "b.txt": "efgh" });

  const result = await scanDirectories({ roots: [directory] });
  assert.equal(result.stats.filesScanned, 2);
  assert.equal(result.stats.candidates, 2);
  assert.equal(result.groups.length, 0);
});

test("files with unique sizes are never hash candidates", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "1", "b.txt": "22", "c.txt": "333" });

  const result = await scanDirectories({ roots: [directory] });
  assert.equal(result.stats.filesScanned, 3);
  assert.equal(result.stats.candidates, 0);
  assert.equal(result.groups.length, 0);
});

test("--min-size equivalent filters small files", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "small-a.txt": "x",
    "small-b.txt": "x",
    "big-a.txt": "0123456789",
    "big-b.txt": "0123456789",
  });

  const result = await scanDirectories({ roots: [directory], minSize: 5 });
  assert.equal(result.stats.filesScanned, 2);
  assert.equal(result.stats.candidates, 2);
  assert.equal(result.stats.groups, 1);
  assert.equal(result.stats.bytesWasted, 10);
});

test("excludes matching files at any depth", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "keep-a.txt": "same",
    "keep-b.txt": "same",
    "one.log": "same",
    "nested/two.log": "same",
  });

  const result = await scanDirectories({ roots: [directory], excludes: ["*.log"] });
  assert.equal(result.stats.filesScanned, 2);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0]?.files.length, 2);
});

test("excludes matching directories", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "keep/a.txt": "same",
    "skip/a.txt": "same",
  });

  const result = await scanDirectories({ roots: [directory], excludes: ["skip"] });
  assert.equal(result.stats.filesScanned, 1);
  assert.equal(result.groups.length, 0);
});

test("scans nested directories", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "x/a.bin": "payload",
    "y/z/b.bin": "payload",
  });

  const result = await scanDirectories({ roots: [directory] });
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0]?.files.length, 2);
  assert.equal(result.stats.bytesWasted, 7);
});

test("multiple roots are combined and sorted by absolute path", async (t) => {
  const directory = await makeTempDir(t);
  const rootA = join(directory, "a-root");
  const rootB = join(directory, "b-root");
  await writeFiles(rootA, { "copy.bin": "same" });
  await writeFiles(rootB, { "copy.bin": "same" });

  const result = await scanDirectories({ roots: [rootB, rootA] });
  assert.equal(result.stats.filesScanned, 2);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0]?.keeper.path, join(rootA, "copy.bin"));
});

test("overlapping roots do not double-count files", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "a.txt": "same",
    "sub/b.txt": "same",
  });

  const result = await scanDirectories({ roots: [directory, join(directory, "sub")] });
  assert.equal(result.stats.filesScanned, 2);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0]?.files.length, 2);
});

test("empty directory produces empty stats", async (t) => {
  const directory = await makeTempDir(t);
  const result = await scanDirectories({ roots: [directory] });
  assert.deepEqual(result.stats, {
    filesScanned: 0,
    candidates: 0,
    groups: 0,
    bytesWasted: 0,
  });
});

test("zero-byte files are duplicates at the default minimum size", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "empty-a": "", "empty-b": "" });

  const result = await scanDirectories({ roots: [directory] });
  assert.equal(result.stats.candidates, 2);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0]?.size, 0);
  assert.equal(result.stats.bytesWasted, 0);
});

test("file symlinks are not followed", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "target.txt": "same", "copy.txt": "same" });

  const created = await tryCreateSymlink(
    join(directory, "target.txt"),
    join(directory, "link.txt"),
    "file",
  );
  if (!created) {
    t.skip("symlink creation is not permitted on this platform");
    return;
  }

  const result = await scanDirectories({ roots: [directory] });
  assert.equal(result.stats.filesScanned, 2);
  assert.equal(result.groups[0]?.files.length, 2);
});

test("directory symlinks are not followed", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "real/data.txt": "same" });

  const type = process.platform === "win32" ? "junction" : "dir";
  const created = await tryCreateSymlink(join(directory, "real"), join(directory, "linked"), type);
  if (!created) {
    t.skip("symlink creation is not permitted on this platform");
    return;
  }

  const result = await scanDirectories({ roots: [directory] });
  assert.equal(result.stats.filesScanned, 1);
  assert.equal(result.groups.length, 0);
});

test("a symlinked root is rejected", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "real/a.txt": "same" });

  const type = process.platform === "win32" ? "junction" : "dir";
  const created = await tryCreateSymlink(join(directory, "real"), join(directory, "linked"), type);
  if (!created) {
    t.skip("symlink creation is not permitted on this platform");
    return;
  }

  await assert.rejects(
    () => scanDirectories({ roots: [join(directory, "linked")] }),
    /symbolic link/,
  );
});

test("missing roots are rejected", async (t) => {
  const directory = await makeTempDir(t);
  await assert.rejects(
    () => scanDirectories({ roots: [join(directory, "missing")] }),
    /cannot scan/,
  );
});

test("a file passed as a root is rejected", async (t) => {
  const directory = await makeTempDir(t);
  const filePath = join(directory, "not-a-directory.txt");
  await writeFile(filePath, "content");

  await assert.rejects(() => scanDirectories({ roots: [filePath] }), /not a directory/);
});

test("wasted bytes count every copy beyond the keeper", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "one.bin": "12345",
    "two.bin": "12345",
    "three.bin": "12345",
  });

  const result = await scanDirectories({ roots: [directory] });
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0]?.duplicates.length, 2);
  assert.equal(result.stats.bytesWasted, 10);
});

test("only patterns restrict the scan to matching files", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, {
    "a.txt": "same",
    "b.txt": "same",
    "c.md": "same",
    "nested/d.txt": "same",
  });

  const result = await scanDirectories({ roots: [directory], only: ["*.txt"] });
  assert.equal(result.stats.filesScanned, 3);
  assert.equal(result.groups.length, 1);
  assert.deepEqual(
    result.groups[0]?.files.map((file) => basename(file.path)),
    ["a.txt", "b.txt", "d.txt"],
  );
});

test("only patterns with a slash match the root-relative path", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "keep/a.bin": "x", "skip/b.bin": "x" });

  const result = await scanDirectories({ roots: [directory], only: ["keep/**"] });
  assert.equal(result.stats.filesScanned, 1);
});

test("a cache file reuses hashes for unchanged files", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const cacheFile = join(directory, "cache.json");

  const first = await scanDirectories({ roots: [directory], cacheFile });
  assert.equal(first.stats.filesScanned, 2, "the cache file itself is not scanned");
  assert.equal(first.stats.cacheHits, 0);
  assert.equal(first.stats.cacheMisses, 2);
  assert.equal(first.groups.length, 1);

  const second = await scanDirectories({ roots: [directory], cacheFile });
  assert.equal(second.stats.cacheHits, 2);
  assert.equal(second.stats.cacheMisses, 0);
  assert.equal(second.groups.length, 1);
  assert.equal(second.groups[0]?.hash, first.groups[0]?.hash);
});

test("the cache is invalidated when a file changes", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same", "c.txt": "same" });
  const cacheFile = join(directory, "cache.json");
  await scanDirectories({ roots: [directory], cacheFile });

  // Same size, different content: only the mtime can invalidate this entry.
  await writeFiles(directory, { "a.txt": "diff" });
  const result = await scanDirectories({ roots: [directory], cacheFile });
  assert.equal(result.stats.cacheHits, 2);
  assert.equal(result.stats.cacheMisses, 1);
  assert.equal(result.groups.length, 1);
  assert.deepEqual(
    result.groups[0]?.files.map((file) => basename(file.path)),
    ["b.txt", "c.txt"],
  );
});

test("a corrupt cache file is ignored", async (t) => {
  const directory = await makeTempDir(t);
  await writeFiles(directory, { "a.txt": "same", "b.txt": "same" });
  const cacheFile = join(directory, "cache.json");
  await writeFile(cacheFile, "{ not json");

  const result = await scanDirectories({ roots: [directory], cacheFile });
  assert.equal(result.stats.cacheHits, 0);
  assert.equal(result.stats.cacheMisses, 2);
  assert.equal(result.groups.length, 1);
});
