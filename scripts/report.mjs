#!/usr/bin/env node
import { rmSync, mkdirSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

function parseArgs(argv) {
  const opts = {
    history: process.env.LMOON_HISTORY_PATH || null,
    upstream: process.env.LMOON_UPSTREAM_PATH || null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--history') opts.history = argv[++i]
    else if (a === '--upstream') opts.upstream = argv[++i]
    else throw new Error(`Unknown argument: ${a}`)
  }
  return opts
}

function step(label, cmd, args) {
  console.log(`==> ${label}`)
  const res = spawnSync(cmd, args, { stdio: 'inherit' })
  if (res.error) throw res.error
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status}`)
  }
}

const opts = parseArgs(process.argv.slice(2))

// Start from a clean dist/ directory so stale artifacts cannot leak into the report
rmSync('dist', { recursive: true, force: true })
mkdirSync('dist', { recursive: true })

// 1. Test + MoonBit coverage + build + CLI smoke + corpus verification (verify.sh -> check.mjs)
step('Verify compiler, coverage, and corpus', 'bash', ['scripts/verify.sh'])

// 2. Execution speed benchmark (3-track: lyren-native vs lmoon native/js vs mooncakes native/js)
step('Run 3-track execution speed benchmarks', process.execPath, ['scripts/exec-bench.mjs'])

// 3. Transpiler benchmark (real corpus batch + synthetic 100/1k/10k/100k) + report.json
step('Run benchmarks and build report.json', process.execPath, ['scripts/bench.mjs'])

// 3. Lightweight history (1 entry if no prior history; deduped by sha x condition)
const historyArgs = ['scripts/history.mjs', '--report', 'dist/report.json', '--out', 'dist/history.json']
if (opts.history && existsSync(opts.history)) {
  historyArgs.push('--existing', resolve(opts.history))
}
step('Build history.json', process.execPath, historyArgs)

// 4. Generate static site (index.html + dashboard.js + .nojekyll)
const siteArgs = ['scripts/site.mjs', '--report', 'dist/report.json', '--history', 'dist/history.json']
if (opts.upstream && existsSync(opts.upstream)) {
  siteArgs.push('--upstream', resolve(opts.upstream))
}
step('Generate dashboard site', process.execPath, siteArgs)
