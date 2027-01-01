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
3. Run `node scripts/bench.mjs && node scripts/site.mjs` and open `dist/index.html`. The benchmark measures in-memory translation, including lexing and code emission, with 15 samples after warmup. The real batch varies with coverage. Use fixed-size synthetic rows for comparisons across commits. The 100k-line case consists of 50k arithmetic functions. These measurements exclude MoonBit compilation and program execution.
4. CI runs on pushes to main and pull requests. Build errors, mismatched outputs, lost required cases, coverage below 90% and dashboard smoke failures block publication. Only main publishes to gh-pages. The published report records the commit, runner and raw timing samples.
