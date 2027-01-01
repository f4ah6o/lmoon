#!/usr/bin/env node
import assert from 'node:assert/strict'
import { buildHistoryEntry, mergeHistory, areComparable } from './history.mjs'

function makeReport(overrides = {}) {
  return {
    sha: '1111111111111111111111111111111111111111',
    run: '100',
    date: '2027-01-02T00:00:00.000Z',
    upstream: '8'.repeat(64),
    cpu: 'AMD EPYC 9V74',
    os: 'linux x64',
    moon: 'moon 0.1.20261218',
    node: 'v24.24.0',
    conditionKey: 'cond-a',
    coverage: [
      { name: 'expr.mbt', hit: 220, count: 228 },
      { name: 'Total', hit: 584, count: 597 },
    ],
    cases: [
      { file: 'guide/hello.lyr', status: 'matched', oracle: 'upstream' },
      { file: 'guide/ex-os.lyr', status: 'unsupported', reason: 'test' },
    ],
    benchmarks: [
      {
        id: 'corpus-matched',
        kind: 'real',
        name: 'Verified corpus',
        lines: 724,
        files: 29,
        loops: 10,
        warmup: 3,
        sampleCount: 15,
        inputId: 'real-id-1',
        samples: Array(15).fill(1.0),
        median: 1.0,
        p90: 1.2,
        rate: 724000,
      },
      {
        id: 'synthetic-100000',
        kind: 'synthetic',
        name: 'Synthetic',
        lines: 100000,
        files: 1,
        loops: 1,
        warmup: 3,
        sampleCount: 15,
        inputId: 'syn-100k-1',
        samples: Array(15).fill(200.0),
        median: 200.0,
        p90: 240.0,
        rate: 500000,
      },
    ],
    ...overrides,
  }
}

let passed = 0
let failed = 0
function test(name, fn) {
  try {
    fn()
    console.log(`PASS ${name}`)
    passed++
  } catch (err) {
    console.error(`FAIL ${name}: ${err.stack || err.message}`)
    failed++
  }
}

test('single run creates 1-point history with no fabricated baseline', () => {
  const h = mergeHistory(null, makeReport())
  assert.equal(h.schemaVersion, 1)
  assert.equal(h.entries.length, 1)
  assert.equal(h.entries[0].sha, '1111111111111111111111111111111111111111')
  assert.equal(h.entries[0].coverage.hit, 584)
  assert.equal(h.entries[0].examples.matched, 1)
})

test('deduplicates same sha x conditionKey', () => {
  const h1 = mergeHistory(null, makeReport({ run: '100' }))
  const h2 = mergeHistory(h1, makeReport({ run: '101', date: '2027-01-02T01:00:00.000Z' }))
  assert.equal(h2.entries.length, 1)
  assert.equal(h2.entries[0].run, '101')
})

test('preserves same sha when measurement condition differs', () => {
  const h1 = mergeHistory(null, makeReport({ conditionKey: 'cond-a' }))
  const h2 = mergeHistory(h1, makeReport({ conditionKey: 'cond-b', cpu: 'Other CPU' }))
  assert.equal(h2.entries.length, 2)
  assert.equal(areComparable(h2.entries[0], h2.entries[1], 'synthetic100k'), false)
})

test('caps history at maxEntries (30)', () => {
  let h = null
  for (let i = 0; i < 35; i++) {
    const sha = String(i).padStart(40, '0')
    h = mergeHistory(h, makeReport({ sha }), 30)
  }
  assert.equal(h.entries.length, 30)
  assert.equal(h.entries[0].sha, String(5).padStart(40, '0'))
  assert.equal(h.entries[29].sha, String(34).padStart(40, '0'))
})

test('areComparable checks both conditionKey and inputId', () => {
  const e1 = buildHistoryEntry(makeReport({ sha: 'a'.repeat(40) }))
  const e2 = buildHistoryEntry(makeReport({ sha: 'b'.repeat(40) }))
  assert.equal(areComparable(e1, e2, 'synthetic100k'), true)
  assert.equal(areComparable(e1, e2, 'corpus'), true)

  const rDiffCorpus = makeReport({ sha: 'c'.repeat(40) })
  rDiffCorpus.benchmarks[0].inputId = 'real-id-2'
  const e3 = buildHistoryEntry(rDiffCorpus)
  assert.equal(areComparable(e1, e3, 'corpus'), false)
  assert.equal(areComparable(e1, e3, 'synthetic100k'), true)
})

console.log(`report/history tests: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
