# Execution Speed Benchmark (3-Track Comparison)

This directory defines reproducible execution-speed benchmarks comparing three independent execution tracks on identical workloads, inputs, and exact golden outputs:

1. **`lyren-native`**: Direct execution of the `.lyr` source compiled ahead-of-time with the upstream Lyren compiler (`lyr build`), target `native` (Linux x86-64 ELF).
2. **`lmoon-native` / `lmoon-js`**: The exact same `.lyr` source transpiled unmodified by `f4ah6o/lmoon` (`transpile()`), then compiled with `moon build --release` for both `--target native` (apples-to-apples native comparison) and `--target js` (lmoon's documented JS/Node target).
3. **`mooncakes-native` / `mooncakes-js`**: Idiomatic MoonBit implementations using official Mooncakes / MoonBit standard library packages, compiled with `moon build --release` for both `--target native` and `--target js`.

The Mooncakes benchmark module (`bench/exec/mooncakes/`) is intentionally isolated from the root `f4ah6o/lmoon` module so the transpiler itself remains zero-dependency Pure MoonBit and `npm test` remains strictly offline.

## Workloads

| ID | Algorithm | Input & Iterations | Golden Output | Mooncakes / Stdlib Counterpart | License |
| --- | --- | --- | --- | --- | --- |
| `sha256-chain` | FIPS 180-4 SHA-256 iterated hash chain (`h_{k+1} = SHA256(h_k)`) | 32-byte ASCII seed `lmoon-bench-sha256-seed-v1-00000`, `50,000` rounds | `9ed190e131703bebff7444718d9d73f5280c6ec6aefff700956c7ac62851d3c7` | `moonbitlang/x/crypto` (`moonbitlang/x@0.5.10`) | Apache-2.0 |
| `sort-u32` | Deterministic LCG (`x = (x * 75 + 74) mod 65537`) + ascending sort | `8,192` `u32` elements × `40` rounds (`327,680` elements sorted) | `sorted=8192 rounds=40 first=1 mid=32335 last=65532 xor=64642` | `moonbitlang/core` (`Array::sort`) | Apache-2.0 |

## Measurement Protocol

- **Compile vs. Execution Separation**: `transpileMs` (lmoon only) and `buildMs` (AOT/release build) are measured and reported separately from `execMedianMs` / `execP90Ms` / `execMinMs` / `execMaxMs`.
- **Interleaved Sampling**: Pre-built binaries/bundles are executed in rotated round-robin order (`WARMUP = 2`, `SAMPLES = 7`) so runner CPU/thermal drift affects every track equally.
- **Exact Output Verification**: Every single sample asserts exact stdout equality against the golden payload (for `lyren-native`, the Lyren runtime's trailing `value ()\n` epilogue after `main ()` is stripped before comparing the payload; all other tracks compare raw stdout verbatim). Any mismatch fails verification immediately and suppresses speed ratios.
- **Negative Controls**:
  - **Spawn overhead floor**: `bin_noop` (`native` and `js`, plus `lyren` `noop.lyr` when available) measures trivial process startup latency to prove workload runtimes are well above the harness launch floor.
  - **Failure / mismatch guards**: Untranslatable Lyren input must fail immediately with `ERROR ...`, and mismatched outputs must reject ratio computation.
- **Explicit Status**: If an execution environment is unavailable (e.g., `lyr` binary absent offline or mooncakes registry unreachable), that track is explicitly marked `not_run` or `blocked` with its reason rather than fabricating values.
