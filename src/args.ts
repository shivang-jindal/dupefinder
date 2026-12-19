import { VERSION } from "./version.ts";

export interface CliOptions {
  roots: string[];
  minSize: number;
  excludes: string[];
  only: string[];
  cacheFile?: string;
  config?: string;
  json: boolean;
  report: boolean;
  dryRun: boolean;
  delete: boolean;
  yes: boolean;
  help: boolean;
  version: boolean;
}

/** Values a config file can supply as defaults. */
export interface ConfigDefaults {
  roots?: string[];
  minSize?: number;
  excludes?: string[];
  only?: string[];
  cache?: string;
  json?: boolean;
  report?: boolean;
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

const DEFAULT_OPTIONS: CliOptions = {
  roots: [],
  minSize: 0,
  excludes: [],
  only: [],
  json: false,
  report: false,
  dryRun: true,
  delete: false,
  yes: false,
  help: false,
  version: false,
};

function parseByteCount(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new UsageError(`--min-size must be a non-negative integer byte count, got "${raw}"`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new UsageError(`--min-size is too large: "${raw}"`);
  }
  return value;
}

export function parseArgs(argv: readonly string[], defaults: ConfigDefaults = {}): CliOptions {
  const options: CliOptions = { ...DEFAULT_OPTIONS, roots: [], excludes: [], only: [] };
  const seen = new Set<string>();
  let deleteFlag = false;
  let dryRunFlag = false;
  let endOfOptions = false;

  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];

    if (endOfOptions) {
      options.roots.push(argument);
      continue;
    }

    if (argument === "--") {
      endOfOptions = true;
      continue;
    }

    if (argument === "-h" || argument === "--help") {
      options.help = true;
      continue;
    }

    if (argument === "-v" || argument === "--version") {
      options.version = true;
      continue;
    }

    if (argument.startsWith("-") && argument !== "-") {
      if (!argument.startsWith("--")) {
        throw new UsageError(`unknown option "${argument}"`);
      }

      const equalsIndex = argument.indexOf("=");
      const name = equalsIndex === -1 ? argument : argument.slice(0, equalsIndex);
      const inlineValue = equalsIndex === -1 ? undefined : argument.slice(equalsIndex + 1);
      seen.add(name);

      const takeValue = (): string => {
        if (inlineValue !== undefined) return inlineValue;
        const next = argv[index + 1];
        // A following option is a forgotten value, not a value.
        if (next === undefined || next === "" || next.startsWith("--") || next === "-h" || next === "-v") {
          throw new UsageError(`${name} requires a value`);
        }
        index++;
        return next;
      };

      const forbidValue = (): void => {
        if (inlineValue !== undefined) {
          throw new UsageError(`${name} does not take a value`);
        }
      };

      switch (name) {
        case "--min-size": {
          options.minSize = parseByteCount(takeValue());
          break;
        }
        case "--exclude": {
          const pattern = takeValue();
          if (pattern.length === 0) {
            throw new UsageError("--exclude requires a non-empty glob");
          }
          options.excludes.push(pattern);
          break;
        }
        case "--only": {
          const pattern = takeValue();
          if (pattern.length === 0) {
            throw new UsageError("--only requires a non-empty glob");
          }
          options.only.push(pattern);
          break;
        }
        case "--cache": {
          const file = takeValue();
          if (file.length === 0) {
            throw new UsageError("--cache requires a file path");
          }
          options.cacheFile = file;
          break;
        }
        case "--config": {
          const file = takeValue();
          if (file.length === 0) {
            throw new UsageError("--config requires a file path");
          }
          options.config = file;
          break;
        }
        case "--json": {
          forbidValue();
          options.json = true;
          break;
        }
        case "--report": {
          forbidValue();
          options.report = true;
          break;
        }
        case "--dry-run": {
          forbidValue();
          dryRunFlag = true;
          break;
        }
        case "--delete": {
          forbidValue();
          deleteFlag = true;
          break;
        }
        case "--yes": {
          forbidValue();
          options.yes = true;
          break;
        }
        default:
          throw new UsageError(`unknown option "${name}"`);
      }
      continue;
    }

    options.roots.push(argument);
  }

  options.delete = deleteFlag;
  options.dryRun = !deleteFlag;

  if (options.help || options.version) {
    return options;
  }

  // Config-file values are defaults: anything named on the command line wins.
  if (options.roots.length === 0 && defaults.roots !== undefined) options.roots = [...defaults.roots];
  if (!seen.has("--min-size") && defaults.minSize !== undefined) options.minSize = defaults.minSize;
  if (!seen.has("--exclude") && defaults.excludes !== undefined) options.excludes = [...defaults.excludes];
  if (!seen.has("--only") && defaults.only !== undefined) options.only = [...defaults.only];
  if (!seen.has("--cache") && defaults.cache !== undefined) options.cacheFile = defaults.cache;
  if (!seen.has("--json") && !seen.has("--report") && defaults.json === true) options.json = true;
  if (!seen.has("--report") && !seen.has("--json") && defaults.report === true) options.report = true;

  if (options.json && options.report) {
    throw new UsageError("--json and --report cannot be combined");
  }

  if (deleteFlag && dryRunFlag) {
    throw new UsageError("--delete and --dry-run cannot be combined");
  }

  if (deleteFlag && !options.yes) {
    throw new UsageError("--delete requires --yes");
  }

  if (!deleteFlag && options.yes) {
    throw new UsageError("--yes only makes sense with --delete");
  }

  if (options.roots.length === 0) {
    throw new UsageError("at least one directory is required");
  }

  return options;
}

export function helpText(): string {
  return `dupefinder ${VERSION} - find duplicate files by size, then SHA-256

Usage:
  dupefinder [options] <directory>...

Scans one or more directories, groups files by size, and hashes only files
whose size is shared with another file. Symlinks are never followed.

Options:
  --min-size <bytes>   Ignore files smaller than this (default: 0)
  --exclude <glob>     Exclude matching paths; may be repeated
  --only <glob>        Scan only matching files; may be repeated
  --cache <file>       Reuse SHA-256 hashes of unchanged files between runs
  --config <file>      Read defaults from a JSON config file
  --json               Print machine-readable JSON
  --report             Print a detailed human report
  --dry-run            Show what would be removed (default)
  --delete             Delete duplicates; requires --yes
  --yes                Confirm deletion
  -h, --help           Show this help
  -v, --version        Show the version

Exclude patterns are matched against root-relative paths. A pattern without
a slash is matched against the basename, so "*.log" matches at any depth.

Inside each duplicate group, files are sorted by absolute path and the first
file is kept. --delete only removes a file after its keeper and its content
have been revalidated.

Config:
  Defaults can come from a JSON file: ~/.dupefinderrc.json,
  ./.dupefinderrc.json, $DUPEFINDER_CONFIG or --config <file> (the most
  specific one that exists wins). Keys: roots, minSize, exclude, only, cache,
  json, report. Command-line flags override the file.

Exit codes:
  0  success
  1  scan or deletion error
  2  invalid usage
`;
}
