import assert from "node:assert/strict";
import test from "node:test";
import { globToRegExp, isExcluded } from "../src/glob.ts";

test("* matches within a single path segment", () => {
  const expression = globToRegExp("*.log");
  assert.equal(expression.test("error.log"), true);
  assert.equal(expression.test("nested/error.log"), false);
});

test("** crosses directory separators", () => {
  const expression = globToRegExp("**/*.txt");
  assert.equal(expression.test("notes.txt"), true);
  assert.equal(expression.test("a/b/notes.txt"), true);
  assert.equal(expression.test("notes.md"), false);
});

test("**/ can match zero directories", () => {
  const expression = globToRegExp("a/**/b");
  assert.equal(expression.test("a/b"), true);
  assert.equal(expression.test("a/x/b"), true);
  assert.equal(expression.test("a/x/y/b"), true);
});

test("? matches one non-separator character", () => {
  const expression = globToRegExp("file?.txt");
  assert.equal(expression.test("file1.txt"), true);
  assert.equal(expression.test("file10.txt"), false);
  assert.equal(expression.test("file/.txt"), false);
});

test("character classes and negated classes work", () => {
  assert.equal(globToRegExp("[ab].txt").test("a.txt"), true);
  assert.equal(globToRegExp("[ab].txt").test("c.txt"), false);
  assert.equal(globToRegExp("[!ab].txt").test("c.txt"), true);
  assert.equal(globToRegExp("[!ab].txt").test("a.txt"), false);
});

test("slash-free exclude patterns match the basename at any depth", () => {
  assert.equal(isExcluded("deep/nested/error.log", ["*.log"]), true);
  assert.equal(isExcluded("deep/nested/error.txt", ["*.log"]), false);
});

test("exclude patterns with a slash match the root-relative path", () => {
  assert.equal(isExcluded("dist/app.js", ["dist/**"]), true);
  assert.equal(isExcluded("src/app.js", ["dist/**"]), false);
});

test("no patterns or non-matching patterns exclude nothing", () => {
  assert.equal(isExcluded("src/app.js", []), false);
  assert.equal(isExcluded("src/app.js", ["*.css"]), false);
});

test("windows-style relative paths are normalized", () => {
  assert.equal(isExcluded("deep\\nested\\error.log", ["*.log"]), true);
});
