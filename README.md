# dupefinder

[![CI](https://github.com/shivang-jindal/dupefinder/actions/workflows/ci.yml/badge.svg)](https://github.com/shivang-jindal/dupefinder/actions/workflows/ci.yml)

A zero-dependency duplicate file finder for Node 24. It groups files by size, hashes only the groups that could contain duplicates with SHA-256, and can safely remove the extra copies.

No build step, no install step, no paid tier: the source is TypeScript that Node 24 runs directly.

## Why

Duplicate files quietly eat disk space: downloaded installers, exported photos, copies of copies. Paid duplicate finders exist, but this one is small, readable, scriptable, and local. It never uploads a path or a byte.

## Install

Requires Node.js 24 or newer.

```sh
git clone https://github.com/shivang-jindal/dupefinder.git
cd dupefinder
node src/cli.ts --help
```

Optionally make the command global:

```sh
npm link
dupefinder --help
```

There are no runtime or development dependencies.

## Usage

Scan one or more directories (nothing is deleted by default):

```sh
node src/cli.ts ~/Downloads ~/Pictures
```

Detailed human report:

```sh
node src/cli.ts --report ~/Downloads
```

Machine-readable output:

```sh
node src/cli.ts --json ~/Downloads
```

Ignore small files and temporary files:

```sh
node src/cli.ts --min-size 1048576 --exclude "*.tmp" --exclude "node_modules/**" ~/Projects
```

Scan only images, and reuse hashes between runs so unchanged files are not read again:

```sh
node src/cli.ts --only "*.jpg" --only "*.png" --cache ~/.dupefinder-cache.json ~/Pictures
```

Delete duplicates. `--yes` is mandatory:

```sh
node src/cli.ts --delete --yes ~/Downloads
```

### Options

| Option | Meaning |
| --- | --- |
| `--min-size <bytes>` | Ignore files smaller than this. Default `0`. |
| `--exclude <glob>` | Skip matching paths. Repeatable. |
| `--only <glob>` | Scan only matching files. Repeatable. |
| `--cache <file>` | Reuse SHA-256 hashes of unchanged files between runs. |
| `--config <file>` | Read defaults from a JSON config file. |
| `--json` | Print JSON instead of text. |
| `--report` | Print a detailed human report. |
| `--dry-run` | Show what would be removed. This is the default. |
| `--delete` | Remove duplicates. Requires `--yes`. |
| `--yes` | Confirm deletion. |
| `-h`, `--help` | Show help. |
| `-v`, `--version` | Show the version. |

`--json` and `--report` cannot be combined. `--delete` and an explicit `--dry-run` cannot be combined.

### Config file

Defaults can live in a JSON config file instead of being retyped on every run:

```json
{
  "roots": ["~/Downloads", "~/Pictures"],
  "minSize": 1024,
  "exclude": ["node_modules", "*.tmp"],
  "only": ["*.jpg", "*.png"],
  "cache": ".dupefinder-cache.json",
  "json": true
}
```

Lookup order, lowest to highest precedence:

1. `~/.dupefinderrc.json` (`%USERPROFILE%` on Windows when `HOME` is unset)
2. `./.dupefinderrc.json` in the working directory
3. `$DUPEFINDER_CONFIG`
4. `--config <file>`

Only the highest-priority file that exists is read. Keys are `roots`, `minSize`, `exclude`, `only`, `cache`, `json` and `report`. Command-line flags always override the file: a repeated list option (`--exclude`, `--only`) replaces the file's list, and directories on the command line replace `roots`. `--help` and `--version` work even when the config file is broken. An explicitly named file (`--config` or `$DUPEFINDER_CONFIG`) that does not exist is an error; the rc files are optional.

### Exclude globs

`--exclude` and `--only` share the same matching rules. A pattern without a slash is matched against the basename, so `*.log` excludes log files at any depth. A pattern with a slash is matched against the root-relative path, so `dist/**` excludes everything under `dist`.

Supported glob syntax: `*`, `**`, `?`, `[abc]`, and `[!abc]`. Matching is case-sensitive on every platform, and negation patterns are not supported.

### Output and summary

For each duplicate group the tool shows the file that will be kept (the first path in sorted order) and every duplicate that would be or was removed.

The summary always reports:

- files scanned (regular files that passed the excludes and minimum size)
- hash candidates (files in a size group with more than one member)
- duplicate groups
- bytes wasted (one copy per group is kept, so this is the size of every extra copy)

Byte sizes in text output use 1024-based units (`KB`, `MB`, ...). JSON and `--report` also show the raw byte count.

## How it works

1. Walk each root without following symlinks.
2. Apply exclude globs and `--min-size`.
3. Group the remaining regular files by exact size.
4. Skip every size that occurs once. A unique size cannot be a duplicate.
5. Stream each candidate through SHA-256 with `node:crypto` (or take the hash from the `--cache` file when path, size and mtime are unchanged), then group by digest.
6. Sort each matching group by absolute path. The first file is the keeper.

This avoids reading the contents of files that cannot possibly have a duplicate.

## Deletion safety

- Nothing is deleted unless `--delete --yes` is passed.
- A group always keeps its first sorted path, and a duplicate is only removed after its keeper still exists and both files are re-hashed to the same digest.
- The target must be a regular file inside one of the scanned roots.
- Every path component from the root to the target is checked with `lstat`; symlink components are refused.
- Symlinks found during a scan are skipped, and a root that is itself a symlink is rejected.
- There is no recycle bin and no undo. Back up important data first.
- Do not run deletion on a directory that another process is actively changing. Node cannot make the final hash-check-and-unlink step fully atomic, so a determined race is still possible.

## Limits

- SHA-256 equality is treated as file equality. A real SHA-256 collision is astronomically unlikely, but this is not a byte-for-byte comparison.
- Hard links are treated as separate paths. Removing one may not reclaim disk space.
- Unreadable files and directories are reported as issues, and the process exits nonzero.
- `--cache` stores SHA-256 hashes keyed by path, size and mtime. A file edited without changing its size or mtime could be served a stale hash in the report; `--delete` re-hashes keeper and target before removing anything. There is no incremental database or resume support beyond the cache file.
- Zero-byte files are duplicates of each other at the default minimum size. Use `--min-size 1` if you do not want them.
- Excludes do not support negation, braces, or platform-specific case folding.
- Memory use grows with the number of files and duplicate groups, not with file size; file contents are streamed.
- The final unlink is a normal filesystem operation. Permissions, read-only files, and open handles can make it fail, and failures are reported.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | Scan or deletion error |
| `2` | Invalid usage |

## Development

```sh
node --test
node src/cli.ts --help
```

The test suite uses `node:test` and real temporary directories. CI runs on Node 24.

## License

MIT. See [LICENSE](LICENSE).
