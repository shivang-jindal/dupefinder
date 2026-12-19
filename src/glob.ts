import { toPosixPath } from "./util.ts";

const cache = new Map<string, RegExp>();

function normalizePattern(pattern: string): string {
  return toPosixPath(pattern).replace(/^\.\//, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseCharacterClass(pattern: string, start: number): { source: string; end: number } | null {
  let index = start + 1;
  let negate = false;

  if (pattern[index] === "!" || pattern[index] === "^") {
    negate = true;
    index++;
  }

  let content = "";
  for (; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === "]" && content.length > 0) {
      return { source: `[${negate ? "^" : ""}${content}]`, end: index };
    }
    if (char === "\\" || char === "]" || char === "^") {
      content += `\\${char}`;
    } else {
      content += char;
    }
  }

  return null;
}

/**
 * Convert a small, portable glob subset to a regular expression.
 *
 * Supported: `*` (within a path segment), `**` (across segments), `?`,
 * character classes such as `[abc]` and `[!abc]`.
 */
export function globToRegExp(pattern: string): RegExp {
  const normalized = normalizePattern(pattern);
  const cached = cache.get(normalized);
  if (cached) return cached;

  let source = "^";

  for (let index = 0; index < normalized.length; index++) {
    const char = normalized[index];

    if (char === "*") {
      if (normalized[index + 1] === "*") {
        index++;
        if (normalized[index + 1] === "/") {
          index++;
          source += "(?:[^/]+/)*";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }

    if (char === "?") {
      source += "[^/]";
      continue;
    }

    if (char === "[") {
      const characterClass = parseCharacterClass(normalized, index);
      if (characterClass) {
        source += characterClass.source;
        index = characterClass.end;
        continue;
      }
    }

    source += escapeRegExp(char);
  }

  source += "$";
  const expression = new RegExp(source);
  cache.set(normalized, expression);
  return expression;
}

/**
 * Match a root-relative POSIX path against glob patterns.
 *
 * A pattern without a slash is matched against the basename, so `*.log`
 * matches log files at any depth. A pattern with a slash is matched against
 * the full root-relative path.
 */
export function matchesGlobs(relativePath: string, patterns: readonly string[]): boolean {
  if (patterns.length === 0) return false;

  const normalizedPath = toPosixPath(relativePath).replace(/^\.\//, "").replace(/\/+$/, "");
  const basename = normalizedPath.split("/").pop() ?? normalizedPath;

  for (const pattern of patterns) {
    const normalizedPattern = normalizePattern(pattern);
    if (normalizedPattern.length === 0) continue;
    const subject = normalizedPattern.includes("/") ? normalizedPath : basename;
    if (globToRegExp(normalizedPattern).test(subject)) {
      return true;
    }
  }

  return false;
}

/** True when the path matches any exclude pattern. */
export function isExcluded(relativePath: string, patterns: readonly string[]): boolean {
  return matchesGlobs(relativePath, patterns);
}
