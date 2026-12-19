#!/usr/bin/env node
import { UsageError, helpText, parseArgs } from "./args.ts";
import { removeDuplicates } from "./delete.ts";
import { buildJsonReport, renderHumanReport } from "./report.ts";
import { scanDirectories } from "./scan.ts";
import { errorMessage } from "./util.ts";
import { VERSION } from "./version.ts";

export async function run(argv: readonly string[]): Promise<number> {
  let options;
  try {
    options = parseArgs(argv);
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
