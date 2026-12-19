import assert from "node:assert/strict";
import test from "node:test";
import { formatBytes } from "../src/report.ts";

test("formatBytes keeps 1024-based units", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1024), "1 KB");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(10 * 1024), "10 KB");
});

test("formatBytes carries into the next unit when rounding reaches 1024", () => {
  assert.equal(formatBytes(1024 * 1024 - 1), "1 MB");
  assert.equal(formatBytes(1024 * 1024), "1 MB");
  assert.equal(formatBytes(1024 * 1024 * 1024 - 1), "1 GB");
});
