import assert from "node:assert/strict";
import test from "node:test";
import { UsageError, parseArgs } from "../src/args.ts";

test("defaults: no deletion, dry run, zero minimum size", () => {
  const options = parseArgs(["some-dir"]);
  assert.deepEqual(options.roots, ["some-dir"]);
  assert.equal(options.minSize, 0);
  assert.deepEqual(options.excludes, []);
  assert.equal(options.json, false);
  assert.equal(options.report, false);
  assert.equal(options.delete, false);
  assert.equal(options.dryRun, true);
});

test("--exclude is repeatable and supports inline values", () => {
  const options = parseArgs(["--exclude", "*.log", "--exclude=tmp/**", "some-dir"]);
  assert.deepEqual(options.excludes, ["*.log", "tmp/**"]);
});

test("--min-size parses separate and inline byte counts", () => {
  assert.equal(parseArgs(["--min-size", "1024", "dir"]).minSize, 1024);
  assert.equal(parseArgs(["--min-size=2048", "dir"]).minSize, 2048);
  assert.equal(parseArgs(["--min-size", "0", "dir"]).minSize, 0);
});

test("--min-size rejects negative, fractional and non-numeric values", () => {
  for (const value of ["-1", "1.5", "ten", ""]) {
    assert.throws(
      () => parseArgs(["--min-size", value, "dir"]),
      (error: unknown) => error instanceof UsageError,
    );
  }
});

test("--delete requires --yes", () => {
  assert.throws(
    () => parseArgs(["--delete", "dir"]),
    (error: unknown) => error instanceof UsageError && /requires --yes/.test(error.message),
  );
  const options = parseArgs(["--delete", "--yes", "dir"]);
  assert.equal(options.delete, true);
  assert.equal(options.dryRun, false);
});

test("--yes without --delete is rejected", () => {
  assert.throws(
    () => parseArgs(["--yes", "dir"]),
    (error: unknown) => error instanceof UsageError && /only makes sense/.test(error.message),
  );
});

test("--delete and --dry-run cannot be combined", () => {
  assert.throws(
    () => parseArgs(["--delete", "--yes", "--dry-run", "dir"]),
    (error: unknown) => error instanceof UsageError && /cannot be combined/.test(error.message),
  );
});

test("--json and --report cannot be combined", () => {
  assert.throws(
    () => parseArgs(["--json", "--report", "dir"]),
    (error: unknown) => error instanceof UsageError && /cannot be combined/.test(error.message),
  );
});

test("-- ends option parsing", () => {
  const options = parseArgs(["--", "--json", "some-dir"]);
  assert.deepEqual(options.roots, ["--json", "some-dir"]);
  assert.equal(options.json, false);
});

test("at least one directory is required", () => {
  assert.throws(
    () => parseArgs([]),
    (error: unknown) => error instanceof UsageError && /directory/.test(error.message),
  );
});

test("--help does not require a directory", () => {
  const options = parseArgs(["--help"]);
  assert.equal(options.help, true);
  assert.deepEqual(options.roots, []);
});

test("unknown options are rejected", () => {
  assert.throws(
    () => parseArgs(["--bogus", "dir"]),
    (error: unknown) => error instanceof UsageError && /unknown option/.test(error.message),
  );
});

test("boolean flags reject inline values", () => {
  assert.throws(
    () => parseArgs(["--json=true", "dir"]),
    (error: unknown) => error instanceof UsageError && /does not take a value/.test(error.message),
  );
});

test("value options do not take the next option as their value", () => {
  assert.throws(
    () => parseArgs(["--exclude", "--json", "dir"]),
    (error: unknown) => error instanceof UsageError && /requires a value/.test(error.message),
  );
  assert.throws(
    () => parseArgs(["--min-size", "--json", "dir"]),
    (error: unknown) => error instanceof UsageError && /requires a value/.test(error.message),
  );
});

test("--only is repeatable and --cache takes a path", () => {
  const options = parseArgs(["--only", "*.jpg", "--only=*.png", "--cache", "hash.json", "dir"]);
  assert.deepEqual(options.only, ["*.jpg", "*.png"]);
  assert.equal(options.cacheFile, "hash.json");
});
