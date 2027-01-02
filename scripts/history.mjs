#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_MAX_ENTRIES = 30

function computeConditionKey(report) {
  if (typeof report.conditionKey === 'string' && report.conditionKey.length > 0) {
    return report.conditionKey
  }
  return createHash('sha256')
    .update(
      JSON.stringify({
        cpu: report.cpu || 'unknown',
        os: report.os || 'unknown',
        moon: report.moon || 'unknown',
        node: report.node || 'unknown',
        upstream: report.upstream || 'unknown',
      })
    )
    .digest('hex')
    .slice(0, 16)
}

export function buildHistoryEntry(report) {
  const totalCov = (report.coverage || []).find((c) => c.name === 'Total')
  if (!totalCov || !totalCov.count) {
    throw new Error('Cannot build history entry: missing Total coverage')
  }
  const cases = Array.isArray(report.cases) ? report.cases : []
  const matched = cases.filter((c) => c.status === 'matched').length
  const benchmarks = Array.isArray(report.benchmarks) ? report.benchmarks : []
  const corpusBench =
    benchmarks.find((b) => b.kind === 'real' || b.name === 'Verified corpus') || benchmarks[0]
  const syn100k =
    benchmarks.find((b) => b.id === 'synthetic-100000' || (b.name === 'Synthetic' && b.lines === 100000)) ||
    benchmarks.at(-1)

  if (!corpusBench || !syn100k) {
    throw new Error('Cannot build history entry: missing benchmark rows')
  }

  const conditionKey = computeConditionKey(report)
  return {
    sha: report.sha,
    run: report.run || null,
    date: report.date,
    upstream: report.upstream,
    conditionKey,
    condition: {
      cpu: report.cpu,
      os: report.os,
      moon: report.moon,
      node: report.node,
    },
    coverage: {
      hit: totalCov.hit,
      count: totalCov.count,
      rate: Number((totalCov.hit / totalCov.count).toFixed(6)),
    },
    examples: {
      matched,
      total: cases.length,
    },
    benchmarks: {
      corpus: {
        lines: corpusBench.lines,
        files: corpusBench.files,
        median: corpusBench.median,
        p90: corpusBench.p90,
        rate: corpusBench.rate,
        inputId: corpusBench.inputId || null,
      },
      synthetic100k: {
        lines: syn100k.lines,
        median: syn100k.median,
        p90: syn100k.p90,
        rate: syn100k.rate,
        inputId: syn100k.inputId || null,
      },
    },
  }
}

export function areComparable(prevEntry, currEntry, metricKind = 'synthetic100k') {
  if (!prevEntry || !currEntry) return false
  if (prevEntry.conditionKey !== currEntry.conditionKey) return false
  if (metricKind === 'corpus') {
    const p = prevEntry.benchmarks?.corpus
    const c = currEntry.benchmarks?.corpus
    if (!p || !c) return false
    if (p.inputId && c.inputId && p.inputId !== c.inputId) return false
    if (p.lines !== c.lines || p.files !== c.files) return false
  } else if (metricKind === 'synthetic100k') {
    const p = prevEntry.benchmarks?.synthetic100k
    const c = currEntry.benchmarks?.synthetic100k
    if (!p || !c) return false
    if (p.inputId && c.inputId && p.inputId !== c.inputId) return false
    if (p.lines !== c.lines) return false
  }
  return true
}

export function mergeHistory(existingHistory, report, maxEntries = DEFAULT_MAX_ENTRIES) {
  const entry = buildHistoryEntry(report)
  const rawList = Array.isArray(existingHistory?.entries) ? existingHistory.entries : []
  const validExisting = rawList.filter(
    (e) =>
      e &&
      typeof e === 'object' &&
      typeof e.sha === 'string' &&
      typeof e.conditionKey === 'string' &&
      typeof e.date === 'string'
  )

  // Deduplicate by (sha, conditionKey): remove any matching prior entry and append latest
  const deduped = validExisting.filter(
    (e) => !(e.sha === entry.sha && e.conditionKey === entry.conditionKey)
  )
  deduped.push(entry)

  const trimmed = deduped.slice(-maxEntries)
  return {
    schemaVersion: 1,
    maxEntries,
    entries: trimmed,
  }
}

function parseArgs(argv) {
  const opts = {
    existing: null,
    report: 'dist/report.json',
    out: 'dist/history.json',
    max: DEFAULT_MAX_ENTRIES,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--existing') opts.existing = next()
    else if (a === '--report') opts.report = next()
    else if (a === '--out') opts.out = next()
    else if (a === '--max') opts.max = Number(next())
    else throw new Error(`Unknown argument: ${a}`)
  }
  if (!Number.isInteger(opts.max) || opts.max < 1 || opts.max > 500) {
    throw new Error(`Invalid --max value: ${opts.max}`)
  }
  return opts
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2))
  const report = JSON.parse(readFileSync(opts.report, 'utf8'))
  let existing = null
  if (opts.existing && existsSync(opts.existing)) {
    try {
      existing = JSON.parse(readFileSync(opts.existing, 'utf8'))
    } catch {
      existing = null
    }
  }
  const merged = mergeHistory(existing, report, opts.max)
  mkdirSync(dirname(resolve(opts.out)), { recursive: true })
  writeFileSync(opts.out, JSON.stringify(merged, null, 2) + '\n')
  console.log(`History updated: ${merged.entries.length} entr${merged.entries.length === 1 ? 'y' : 'ies'}`)
}
