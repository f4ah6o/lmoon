# lmoon · lyren2moon

[Benchmarks and coverage](https://f4ah6o.github.io/lmoon/) · [Raw measurements](https://f4ah6o.github.io/lmoon/report.json) · [CI](https://github.com/f4ah6o/lmoon/actions/workflows/ci.yml) · [Upstream Lyren](https://github.com/lyren-lang/lyren)

A single-file Lyren → MoonBit source translator written in MoonBit. The CLI runs on Node.js. The tested execution target for the generated MoonBit is JS on Node. This is a subset implementation.

## Run the packet example

Use a recent MoonBit toolchain and Node 24. No npm dependencies.

```sh
npm run build
tmp=$(mktemp -d)
echo 'name = "demo/frames"' > "$tmp/moon.mod"
echo 'pkgtype(kind: "executable")' > "$tmp/moon.pkg"
node lyren2moon.mjs corpus/next/frames.lyr -o "$tmp/main.mbt"
(cd "$tmp" && moon run . --target js)
```

Expected stdout

```text
the frame has 300 bytes
the packet is too short
```

Use `-` for stdin or omit `-o` for stdout. Parse failures exit nonzero with a diagnostic on stderr. For embedding, `@lmoon.translate(source)` returns `Result[String, String]`. The CLI writes source only. Use the MoonBit compiler to validate types, names and exhaustiveness.

## Scope

- Clauses, guards, recursive calls, matches, tuple patterns, enums, records and updates, options, arrays, slices, interpolation and selected UTF-8 operations, partial application, pipelines, simple type variables and string failures.
- A layout-sensitive single-file parser. Type declarations must precede their constructors' uses. It recognizes selected library names directly and skips grouped environment imports. Unknown calls may still need a MoonBit implementation.
- Unsigned values use UInt. Narrowing casts mask to 8 or 16 bits. Arithmetic does not enforce narrow overflow or Lyren's safety proofs. Array sizes and borrowing constraints are erased, and slice expressions copy. Some generated helpers use Node APIs for byte conversion and unbuffered output.
- No general ownership checking, resource arenas, arbitrary effect handlers, concurrency or dependent checker. Only run generated programs from trusted inputs.

## Reproduce and extend

`npm run loop` runs verification immediately and again after edits. Overlapping saves are coalesced. Stop with Ctrl+C. This local loop never commits or publishes.

1. Run `npm test` to embed the pinned [corpus](corpus/README.md), exercise the compiler with coverage, build the CLI, compile all accepted translations in an isolated temporary MoonBit module and compare stdout byte for byte. The result is in `dist/cases.json`.
2. Choose a diagnostic, reduce it to a unit test, extend the lexer, parser or emitter, and rerun. Pin each new success in [required.json](scripts/required.json). Use upstream .out files and [interpreter transcripts](corpus/next/transcript.txt) where present. [Local expectations](scripts/expected.json) were derived by reading the programs. The repair exercises should print F. For numeric entry points a separate instrumented build checks the returned value.
3. Run `npm run report` for a clean end-to-end measurement pipeline (`dist/` reset → `scripts/verify.sh` → `scripts/bench.mjs` → `scripts/history.mjs` → `scripts/site.mjs`) and open `dist/index.html`. The benchmark measures in-memory translation, including lexing and code emission, with 15 samples after 3 warmups, keeping the verified real corpus batch separate from fixed-size synthetic inputs (100 / 1k / 10k / 100k lines). `history.json` retains up to 30 recent runs deduplicated by commit SHA × measurement condition; when only 1 run exists it displays 1 point with no fabricated baseline, and it omits naive % deltas when runner/toolchain/input conditions differ.
4. CI runs on pushes to `main` and pull requests. Build errors, mismatched outputs, lost required cases, coverage below 90%, offline test failures, and dashboard smoke failures (Chrome 390px / 1280px) block publication. Only `main` publishes to `gh-pages`.

## Upstream tracking (`npm run upstream:check`)

`npm test` and `npm run loop` remain strictly offline. To check upstream changes in `lyren-lang/lyren` (SHA-256 Git repository) without mixing SHA-256 objects into this SHA-1 repository:

```sh
# Compare corpus/REVISION against latest lyren-lang/lyren main
npm run upstream:check

# Compare against a specific ref and write deterministic JSON
npm run upstream:check -- --ref main --json dist/upstream.json

# Compare two explicit 64-char SHA-256 commits and exit 1 on change
npm run upstream:check -- --base <full-sha256> --ref <full-sha256> --fail-on-change

# Strictly offline check against a local bare/working SHA-256 mirror
npm run upstream:check -- --offline --repo /path/to/lyren.git --ref <full-sha256>
```

### Exit codes & JSON contract

- `0`: Complete comparison succeeded (`--fail-on-change` not set, or no changes).
- `1`: Complete comparison succeeded with upstream changes while `--fail-on-change` is set.
- `2`: Invalid arguments/ref, unsafe output path (e.g. traversal or symlink), network/API failure after bounded retries, or `completeness.status === "incomplete"` (e.g. truncated tree).
- JSON output (`schemaVersion: 1`) records `base`, `head`, `fetchedAt`, `transport`, `completeness`, `historyRelation`, deterministic code-point-sorted `changes`, category counts (`spec`, `syntax_types_semantics_runtime`, `std`, `examples_oracles`, `tests`, `other`), `corpusImpact` (separating pinned 50-file diffs, input changes, expected-only changes, return-value changes, added/removed examples, missing oracles, `repair-*`, `reject/`, transcript count/format drift, and local `corpus/` modifications), `warnings`, and GitHub links.
- Watched directories and category/corpus ingestion rules live in [scripts/upstream-rules.json](scripts/upstream-rules.json).

### Daily schedule & recovery

- `.github/workflows/upstream-check.yml` runs daily at `00:17 UTC` and on manual `workflow_dispatch`.
- The check job runs with read-only permissions (`contents: read`). Publishing to `gh-pages` runs only from trusted `main`, shares `concurrency: pages` with `.github/workflows/ci.yml`, fetches the latest `gh-pages` after acquiring the lock, updates only upstream status without regenerating benchmarks or history, and preserves the last known good `upstream.json` if validation fails.
- **Recovery**: If `gh-pages` ever shows a stale or failed upstream check, re-run **Daily Upstream Check** via `workflow_dispatch` on `main` (for upstream status only) or **Lyren to MoonBit** via `workflow_dispatch` on `main` (to rebuild the full benchmark report, history, and dashboard).
