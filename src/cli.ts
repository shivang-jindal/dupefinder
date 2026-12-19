#!/usr/bin/env node
import { UsageError, helpText, parseArgs } from "./args.ts";
import { findConfigPath, loadConfig } from "./config.ts";
import { removeDuplicates } from "./delete.ts";
import { buildJsonReport, renderHumanReport } from "./report.ts";
import { scanDirectories } from "./scan.ts";
import { errorMessage } from "./util.ts";
import { VERSION } from "./version.ts";

/** True when help or version is requested before any "--" terminator. */
function wantsHelpOrVersion(argv: readonly string[]): boolean {
  for (const argument of argv) {
    if (argument === "--") return false;
    if (argument === "-h" || argument === "--help" || argument === "-v" || argument === "--version") return true;
  }
  return false;
}

export async function run(argv: readonly string[]): Promise<number> {
  let options;
  try {
    // --help and --version work even when a config file is broken.
    const defaults = wantsHelpOrVersion(argv)
      ? {}
      : (loadConfig(findConfigPath(argv), process.env, process.cwd()) ?? {});
    options = parseArgs(argv, defaults);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`dupefinder: ${error.message}`);
      console.error("Try 'dupefinder --help' for usage.");
      return 2;
    }
    console.error(`dupefinder: ${errorMessage(error)}`);
    return 1;
  }

  if (options.help) {
    process.stdout.write(helpText());
    return 0;
  }

  if (options.version) {
    console.log(VERSION);
    return 0;
  }

  try {
    const scan = await scanDirectories({
      roots: options.roots,
      minSize: options.minSize,
      excludes: options.excludes,
      only: options.only,
      cacheFile: options.cacheFile,
    });

    const deletion = options.delete
      ? await removeDuplicates({
          groups: scan.groups,
          roots: scan.roots,
          dryRun: false,
        })
      : undefined;

    if (options.json) {
      console.log(JSON.stringify(buildJsonReport(scan, deletion), null, 2));
    } else {
      console.log(renderHumanReport(scan, deletion, { report: options.report }));
    }

    if (scan.issues.length > 0) return 1;
    if (deletion && (deletion.errors > 0 || deletion.skipped > 0)) return 1;
    return 0;
  } catch (error) {
    const message = errorMessage(error);
    if (options.json) {
      console.log(JSON.stringify({ tool: "dupefinder", version: VERSION, error: message }, null, 2));
    } else {
      console.error(`dupefinder: ${message}`);
    }
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2));
}
