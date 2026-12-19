import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { findConfigPath, loadConfig } from "../src/config.ts";
import { UsageError } from "../src/args.ts";

const CLI_PATH = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

async function sandbox(t: { after(fn: () => void | Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), "dupefinder-config-"));
  const home = join(root, "home");
  const work = join(root, "work");
  await mkdir(home);
  await mkdir(work);
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const write = async (relative: string, content: unknown): Promise<string> => {
    const target = join(root, relative);
    await writeFile(target, typeof content === "string" ? content : JSON.stringify(content));
    return target;
  };
  return { root, home, work, write };
}

function cli(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, HOME: join(cwd, "no-such-home"), ...env },
  });
}

test("findConfigPath reads --config in both forms and stops at --", () => {
  assert.equal(findConfigPath(["--config", "a.json", "dir"]), "a.json");
  assert.equal(findConfigPath(["--config=b.json", "dir"]), "b.json");
  assert.equal(findConfigPath(["dir"]), undefined);
  assert.equal(findConfigPath(["--", "--config", "a.json"]), undefined);
});

test("loadConfig maps every supported key", async (t) => {
  const box = await sandbox(t);
  await box.write("work/.dupefinderrc.json", {
    roots: ["photos"],
    minSize: 1024,
    exclude: ["node_modules"],
    only: ["*.jpg"],
    cache: "hashes.json",
    json: true,
  });
  const config = loadConfig(undefined, { HOME: box.home }, box.work);
  assert.deepEqual(config, {
    roots: ["photos"],
    minSize: 1024,
    excludes: ["node_modules"],
    only: ["*.jpg"],
    cache: "hashes.json",
    json: true,
  });
});

test("precedence: project rc beats home rc, env beats project, --config beats env", async (t) => {
  const box = await sandbox(t);
  await box.write("home/.dupefinderrc.json", { minSize: 1 });
  await box.write("work/.dupefinderrc.json", { minSize: 2 });
  assert.equal(loadConfig(undefined, { HOME: box.home }, box.work)?.minSize, 2);

  const fromEnv = await box.write("env.json", { minSize: 3 });
  assert.equal(loadConfig(undefined, { HOME: box.home, DUPEFINDER_CONFIG: fromEnv }, box.work)?.minSize, 3);

  const explicit = await box.write("explicit.json", { minSize: 4 });
  assert.equal(
    loadConfig(explicit, { HOME: box.home, DUPEFINDER_CONFIG: fromEnv }, box.work)?.minSize,
    4,
  );
});

test("loadConfig returns undefined when no config exists", async (t) => {
  const box = await sandbox(t);
  assert.equal(loadConfig(undefined, { HOME: box.home }, box.work), undefined);
});

test("a missing explicit config file is an error", async (t) => {
  const box = await sandbox(t);
  assert.throws(
    () => loadConfig(join(box.root, "nope.json"), { HOME: box.home }, box.work),
    (error: unknown) => error instanceof UsageError && /config file not found/.test(error.message),
  );
});

test("invalid JSON and non-object configs are rejected", async (t) => {
  const box = await sandbox(t);
  const path = await box.write("work/.dupefinderrc.json", "{ nope");
  assert.throws(
    () => loadConfig(undefined, { HOME: box.home }, box.work),
    (error: unknown) => error instanceof UsageError && error.message.includes(path),
  );

  await writeFile(path, "[1, 2]");
  assert.throws(
    () => loadConfig(undefined, { HOME: box.home }, box.work),
    (error: unknown) => error instanceof UsageError && /must be a JSON object/.test(error.message),
  );
});

test("unknown keys and wrong types are rejected", async (t) => {
  const box = await sandbox(t);
  await box.write("work/.dupefinderrc.json", { minSize: -1 });
  assert.throws(
    () => loadConfig(undefined, { HOME: box.home }, box.work),
    (error: unknown) => error instanceof UsageError && /non-negative integer/.test(error.message),
  );

  await box.write("work/.dupefinderrc.json", { exclude: [1] });
  assert.throws(
    () => loadConfig(undefined, { HOME: box.home }, box.work),
    (error: unknown) => error instanceof UsageError && /array of non-empty strings/.test(error.message),
  );

  await box.write("work/.dupefinderrc.json", { nope: true });
  assert.throws(
    () => loadConfig(undefined, { HOME: box.home }, box.work),
    (error: unknown) => error instanceof UsageError && /unknown option "nope"/.test(error.message),
  );
});

test("CLI: config roots and json option drive a scan with no arguments", async (t) => {
  const box = await sandbox(t);
  await writeFile(join(box.work, "a.txt"), "same");
  await writeFile(join(box.work, "b.txt"), "same");
  await writeFile(join(box.work, "unique.txt"), "different");
  await box.write("work/.dupefinderrc.json", { roots: ["."], json: true });

  const result = cli(box.work, []);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout) as { mode: string; groups: unknown[] };
  assert.equal(report.mode, "dry-run");
  assert.equal(report.groups.length, 1);
});

test("CLI: a flag overrides the config value", async (t) => {
  const box = await sandbox(t);
  await writeFile(join(box.work, "a.txt"), "same");
  await writeFile(join(box.work, "b.txt"), "same");
  await box.write("work/.dupefinderrc.json", { roots: ["."], json: true, minSize: 999999 });

  const fromConfig = cli(box.work, []);
  assert.equal((JSON.parse(fromConfig.stdout) as { groups: unknown[] }).groups.length, 0);

  const overridden = cli(box.work, ["--min-size", "0"]);
  assert.equal((JSON.parse(overridden.stdout) as { groups: unknown[] }).groups.length, 1);
});

test("CLI: --exclude on the command line replaces the config list", async (t) => {
  const box = await sandbox(t);
  await writeFile(join(box.work, "a.txt"), "same");
  await writeFile(join(box.work, "b.txt"), "same");
  await box.write("work/.dupefinderrc.json", { roots: ["."], json: true, exclude: ["*.txt"] });

  assert.equal((JSON.parse(cli(box.work, []).stdout) as { groups: unknown[] }).groups.length, 0);
  assert.equal(
    (JSON.parse(cli(box.work, ["--exclude", "*.md"]).stdout) as { groups: unknown[] }).groups.length,
    1,
  );
});

test("CLI: --help still works with a broken config file", async (t) => {
  const box = await sandbox(t);
  await box.write("work/.dupefinderrc.json", "{ nope");
  const result = cli(box.work, ["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--config <file>/);
});

test("CLI: a broken config is a usage error", async (t) => {
  const box = await sandbox(t);
  await box.write("work/.dupefinderrc.json", "{ nope");
  const result = cli(box.work, ["."]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /invalid JSON in config/);
});
