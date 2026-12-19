/**
 * Config-file defaults for dupefinder.
 *
 * One JSON file supplies defaults for a scan. Precedence, lowest to highest:
 * ~/.dupefinderrc.json, ./.dupefinderrc.json, $DUPEFINDER_CONFIG, --config.
 * Only the highest-priority file that exists is read; command-line flags win
 * over its values (a repeated list option replaces the file's list).
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { UsageError, type ConfigDefaults } from "./args.ts";

const BOOLEAN_KEYS = new Set(["json", "report"]);
const LIST_KEYS = new Set(["roots", "exclude", "only"]);
const STRING_KEYS = new Set(["cache"]);
const NUMBER_KEYS = new Set(["minSize"]);
const KNOWN_KEYS = [...BOOLEAN_KEYS, ...LIST_KEYS, ...STRING_KEYS, ...NUMBER_KEYS];

function readConfig(path: string): ConfigDefaults {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new UsageError(`cannot read config ${path}: ${(error as Error).message}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new UsageError(`invalid JSON in config ${path}: ${(error as Error).message}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new UsageError(`config ${path} must be a JSON object`);
  }

  const defaults: ConfigDefaults = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!KNOWN_KEYS.includes(key)) {
      throw new UsageError(`unknown option "${key}" in config ${path} (known: ${[...KNOWN_KEYS].sort().join(", ")})`);
    }
    if (BOOLEAN_KEYS.has(key)) {
      if (typeof value !== "boolean") throw new UsageError(`config ${path}: "${key}" must be true or false`);
      if (key === "json") defaults.json = value;
      else defaults.report = value;
    } else if (NUMBER_KEYS.has(key)) {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
        throw new UsageError(`config ${path}: "minSize" must be a non-negative integer byte count`);
      }
      defaults.minSize = value;
    } else if (STRING_KEYS.has(key)) {
      if (typeof value !== "string" || value.length === 0) {
        throw new UsageError(`config ${path}: "cache" must be a non-empty string`);
      }
      defaults.cache = value;
    } else {
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.length === 0)) {
        throw new UsageError(`config ${path}: "${key}" must be an array of non-empty strings`);
      }
      if (key === "roots") defaults.roots = value;
      else if (key === "exclude") defaults.excludes = value;
      else defaults.only = value;
    }
  }
  return defaults;
}

/** Reads the --config value from argv without fully parsing it. */
export function findConfigPath(argv: readonly string[]): string | undefined {
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === "--") return undefined;
    if (argument === "--config") return argv[index + 1];
    if (argument.startsWith("--config=")) return argument.slice("--config=".length);
  }
  return undefined;
}

/**
 * Finds and reads the config file. An explicitly named file (--config or
 * $DUPEFINDER_CONFIG) must exist; the user and project rc files are optional.
 */
export function loadConfig(
  explicitPath: string | undefined,
  env: NodeJS.ProcessEnv,
  cwd: string,
): ConfigDefaults | undefined {
  const home = env.HOME ?? env.USERPROFILE;
  const candidates: string[] = [];
  if (home) candidates.push(join(home, ".dupefinderrc.json"));
  candidates.push(join(cwd, ".dupefinderrc.json"));

  const fromEnv = env.DUPEFINDER_CONFIG;
  if (fromEnv) {
    if (!existsSync(fromEnv)) throw new UsageError(`config file from DUPEFINDER_CONFIG not found: ${fromEnv}`);
    candidates.push(fromEnv);
  }
  if (explicitPath !== undefined) {
    if (!existsSync(explicitPath)) throw new UsageError(`config file not found: ${explicitPath}`);
    candidates.push(explicitPath);
  }

  for (let index = candidates.length - 1; index >= 0; index--) {
    const candidate = candidates[index] as string;
    if (existsSync(candidate)) return readConfig(candidate);
  }
  return undefined;
}
