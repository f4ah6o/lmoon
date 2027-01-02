#!/usr/bin/env node
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
  cpSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { runUpstreamCheck } from './upstream-check.mjs'

function git(cwd, args) {
  return execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.hooksPath=/dev/null', ...args],
    { cwd, encoding: 'utf8' }
  ).trim()
}

function writeRel(root, rel, content) {
  const full = join(root, rel)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, content)
}

function makeTranscript(entries) {
  return entries
    .map(([name, out, val]) => `$ exec --interpret ${name}\n${out}value ${val}\n[0]\n`)
    .join('\n')
}

const baseTranscriptEntries = [
  ['arenas.lyr', 'arena\n', '()'],
  ['arrays.lyr', '', '28'],
  ['effects.lyr', 'eff\n', '()'],
  ['failures.lyr', 'fail\n', '()'],
  ['frames.lyr', 'the frame has 300 bytes\nthe packet is too short\n', '()'],
  ['functions.lyr', '', '48'],
  ['owners.lyr', '', '212'],
  ['sounds.lyr', 'sound\n', '()'],
  ['steps.lyr', '', '460'],
  ['tables.lyr', '', '2310'],
  ['tasks.lyr', 'task\n', '()'],
  ['tune.lyr', 'tune\n', '()'],
]

const work = mkdtempSync(join(tmpdir(), 'lmoon-test-upstream-'))
let passed = 0
let failed = 0

async function test(name, fn) {
  try {
    await fn()
    console.log(`PASS ${name}`)
    passed++
  } catch (err) {
    console.error(`FAIL ${name}: ${err.stack || err.message}`)
    failed++
  }
}

try {
  // Create a local SHA-256 git repository modeling lyren-lang/lyren
  const repo = join(work, 'lyren-sha256')
  mkdirSync(repo)
  git(repo, ['init', '--object-format=sha256', '-b', 'main'])

  writeRel(repo, 'README.md', '# Lyren\n')
  writeRel(repo, 'lyren/.x/spec/grammar.md', '# Grammar v1\n')
  writeRel(repo, 'lyren/compiler/parser.lyr', 'let parse := 1\n')
  writeRel(repo, 'lyren/std/io.lyr', 'let println := 1\n')
  writeRel(repo, 'tests/compiler/basic.lyr', 'let t := 1\n')
  writeRel(repo, 'site/guide/examples/hello.lyr', 'let main := | () -> println "hi"\n')
  writeRel(repo, 'site/guide/examples/hello.out', 'hi\n')
  writeRel(repo, 'site/guide/examples/repair-byte.lyr', 'let main := | () -> println "F"\n')
  writeRel(repo, 'lyren/compiler/examples/next/arrays.lyr', 'let main := | () -> 28\n')
  writeRel(repo, 'lyren/compiler/examples/next/frames.lyr', 'let main := | () -> println "ok"\n')
  writeRel(repo, 'lyren/compiler/examples/next/transcript.txt', makeTranscript(baseTranscriptEntries))
  writeRel(repo, 'lyren/compiler/examples/next/reject/bad.lyr', 'let bad := 0\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-m', 'base'])
  const baseSha = git(repo, ['rev-parse', 'HEAD'])

  // 1. Identical commit -> exit 0 even with --fail-on-change
  await test('identical commit (exit 0 with --fail-on-change)', async () => {
    const out = join(work, 'identical.json')
    const r = await runUpstreamCheck([
      '--offline', '--repo', repo, '--base', baseSha, '--ref', baseSha, '--fail-on-change', '--json', out,
    ])
    assert.equal(r.exitCode, 0)
    assert.equal(r.report.historyRelation, 'identical')
    assert.equal(r.report.hasChanges, false)
    assert.equal(r.report.summary.totalChanged, 0)
    const saved = JSON.parse(readFileSync(out, 'utf8'))
    assert.equal(saved.schemaVersion, 1)
    assert.equal(saved.base.sha, baseSha)
  })

  // 2. Docs-only change
  git(repo, ['checkout', '-b', 'docs-only', baseSha])
  writeRel(repo, 'README.md', '# Lyren updated\n')
  git(repo, ['add', 'README.md'])
  git(repo, ['commit', '-m', 'docs only'])
  const docsSha = git(repo, ['rev-parse', 'HEAD'])

  await test('docs-only change', async () => {
    const r = await runUpstreamCheck([
      '--offline', '--repo', repo, '--base', baseSha, '--ref', docsSha, '--fail-on-change',
    ])
    assert.equal(r.exitCode, 1)
    assert.equal(r.report.historyRelation, 'ancestor')
    assert.equal(r.report.summary.totalChanged, 1)
    assert.equal(r.report.summary.byCategory.spec, 1)
    assert.equal(r.report.corpusImpact.hasCorpusImpact, false)
  })

  // 3. Spec-only change
  git(repo, ['checkout', '-b', 'spec-only', baseSha])
  writeRel(repo, 'lyren/.x/spec/grammar.md', '# Grammar v2\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-m', 'spec only'])
  const specSha = git(repo, ['rev-parse', 'HEAD'])

  await test('spec-only change', async () => {
    const r = await runUpstreamCheck(['--offline', '--repo', repo, '--base', baseSha, '--ref', specSha])
    assert.equal(r.exitCode, 0)
    assert.equal(r.report.summary.byCategory.spec, 1)
    assert.equal(r.report.corpusImpact.hasCorpusImpact, false)
  })

  // 4. .lyr added / deleted / moved + repair + reject
  git(repo, ['checkout', '-b', 'examples-churn', baseSha])
  writeRel(repo, 'site/guide/examples/new-demo.lyr', 'let main := | () -> println "new"\n')
  writeRel(repo, 'site/guide/examples/repair-byte.lyr', 'let main := | () -> println "X"\n')
  writeRel(repo, 'lyren/compiler/examples/next/reject/bad.lyr', 'let bad := 1\n')
  git(repo, ['mv', 'lyren/compiler/examples/next/frames.lyr', 'lyren/compiler/examples/next/frames-v2.lyr'])
  git(repo, ['rm', 'site/guide/examples/hello.lyr'])
  git(repo, ['add', '.'])
  git(repo, ['commit', '-m', 'examples churn'])
  const churnSha = git(repo, ['rev-parse', 'HEAD'])

  await test('.lyr added, deleted, moved, repair, reject', async () => {
    const r = await runUpstreamCheck(['--offline', '--repo', repo, '--base', baseSha, '--ref', churnSha])
    assert.equal(r.exitCode, 0)
    assert.equal(r.report.corpusImpact.hasCorpusImpact, true)
    assert.ok(r.report.corpusImpact.addedExamples.some((x) => x.path === 'site/guide/examples/new-demo.lyr'))
    assert.ok(r.report.corpusImpact.addedExamples.some((x) => x.path === 'lyren/compiler/examples/next/frames-v2.lyr'))
    assert.ok(r.report.corpusImpact.removedExamples.some((x) => x.path === 'site/guide/examples/hello.lyr'))
    assert.ok(r.report.corpusImpact.removedExamples.some((x) => x.path === 'lyren/compiler/examples/next/frames.lyr'))
    assert.ok(r.report.corpusImpact.repairCasesChanged.some((x) => x.path === 'site/guide/examples/repair-byte.lyr'))
    assert.ok(r.report.corpusImpact.rejectionCasesChanged.some((x) => x.path === 'lyren/compiler/examples/next/reject/bad.lyr'))
    // Deterministic code-point path sorting
    const paths = r.report.changes.map((c) => c.path)
    const sorted = [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    assert.deepEqual(paths, sorted)
  })

  // 5. Expected-only change (.out + transcript stdout + return value + transcript count drop)
  git(repo, ['checkout', '-b', 'expected-only', baseSha])
  writeRel(repo, 'site/guide/examples/hello.out', 'hello!\n')
  const modifiedEntries = baseTranscriptEntries
    .filter(([n]) => n !== 'tune.lyr')
    .map(([n, o, v]) => {
      if (n === 'arrays.lyr') return [n, o, '99']
      if (n === 'frames.lyr') return [n, 'changed stdout\n', v]
      return [n, o, v]
    })
  writeRel(repo, 'lyren/compiler/examples/next/transcript.txt', makeTranscript(modifiedEntries))
  git(repo, ['add', '.'])
  git(repo, ['commit', '-m', 'expected only'])
  const expectedSha = git(repo, ['rev-parse', 'HEAD'])

  await test('expected-only, return value change, transcript count drop', async () => {
    const r = await runUpstreamCheck(['--offline', '--repo', repo, '--base', baseSha, '--ref', expectedSha])
    assert.equal(r.exitCode, 0)
    assert.ok(r.report.corpusImpact.expectedOnlyChanged.some((x) => x.path === 'site/guide/examples/hello.out'))
    assert.ok(r.report.corpusImpact.expectedOnlyChanged.some((x) => x.path === 'lyren/compiler/examples/next/frames.lyr'))
    assert.ok(
      r.report.corpusImpact.returnValueChanged.some(
        (x) => x.path === 'lyren/compiler/examples/next/arrays.lyr' && x.oldValue === 28 && x.newValue === 99
      )
    )
    assert.equal(r.report.corpusImpact.transcriptChanges.formatOrCountChanged, true)
    assert.equal(r.report.corpusImpact.transcriptChanges.headCount, 11)
    assert.ok(r.report.corpusImpact.missingOracles.some((x) => x.path === 'lyren/compiler/examples/next/tune.lyr'))
    assert.ok(r.report.warnings.some((w) => w.code === 'TRANSCRIPT_FORMAT_OR_COUNT_CHANGED'))
  })

  // 6. Local corpus modification detected
  await test('local corpus modification detected without touching repo corpus', async () => {
    const tmpCorpus = join(work, 'corpus-copy')
    cpSync('corpus', tmpCorpus, { recursive: true })
    writeFileSync(join(tmpCorpus, 'guide/hello.lyr'), '// locally modified\n')
    const r = await runUpstreamCheck([
      '--offline', '--repo', repo, '--base', baseSha, '--ref', baseSha, '--corpus', tmpCorpus,
    ])
    assert.equal(r.exitCode, 0)
    assert.ok(r.report.corpusImpact.localModifications.some((m) => m.path === 'guide/hello.lyr' && m.kind === 'modified_local'))
    assert.ok(r.report.warnings.some((w) => w.code === 'LOCAL_CORPUS_MODIFIED'))
  })

  // 7. >300 changed files (proves no 300-file Compare API cap)
  git(repo, ['checkout', '-b', 'many-files', baseSha])
  for (let i = 0; i < 320; i++) {
    writeRel(repo, `tests/bulk/file-${String(i).padStart(3, '0')}.lyr`, `let x${i} := ${i}\n`)
  }
  git(repo, ['add', '.'])
  git(repo, ['commit', '-m', 'add 320 files'])
  const manySha = git(repo, ['rev-parse', 'HEAD'])

  await test('>300 changed files (320 files)', async () => {
    const r = await runUpstreamCheck(['--offline', '--repo', repo, '--base', baseSha, '--ref', manySha])
    assert.equal(r.exitCode, 0)
    assert.equal(r.report.completeness.status, 'complete')
    assert.equal(r.report.summary.totalChanged, 320)
    assert.equal(r.report.summary.byCategory.tests, 320)
  })

  // 8. Non-ancestor / diverged / behind history
  await test('non-ancestor history (diverged & behind)', async () => {
    const rDiv = await runUpstreamCheck(['--offline', '--repo', repo, '--base', docsSha, '--ref', specSha])
    assert.equal(rDiv.exitCode, 0)
    assert.equal(rDiv.report.historyRelation, 'diverged')
    assert.ok(rDiv.report.warnings.some((w) => w.code === 'NON_ANCESTOR_HISTORY'))

    const rBehind = await runUpstreamCheck(['--offline', '--repo', repo, '--base', docsSha, '--ref', baseSha])
    assert.equal(rBehind.exitCode, 0)
    assert.equal(rBehind.report.historyRelation, 'behind')
  })

  // 9. Watched directory disappeared warning
  git(repo, ['checkout', '-b', 'drop-spec', baseSha])
  git(repo, ['rm', '-r', 'lyren/.x/spec'])
  git(repo, ['commit', '-m', 'remove spec dir'])
  const dropSpecSha = git(repo, ['rev-parse', 'HEAD'])

  await test('watched directory disappearance warning', async () => {
    const r = await runUpstreamCheck(['--offline', '--repo', repo, '--base', baseSha, '--ref', dropSpecSha])
    assert.equal(r.exitCode, 0)
    assert.ok(r.report.warnings.some((w) => w.code === 'WATCHED_DIR_DISAPPEARED' && w.path === 'lyren/.x/spec'))
  })

  // 10. Invalid ref, invalid SHA, dangerous output path, symlink rejection -> exit 2
  await test('invalid ref, unsafe path, and symlink write rejected (exit 2)', async () => {
    const rBadRef = await runUpstreamCheck(['--offline', '--repo', repo, '--base', baseSha, '--ref', '--exec=evil'])
    assert.equal(rBadRef.exitCode, 2)
    assert.equal(rBadRef.report.error.code, 'INVALID_REF')

    const rBadSha = await runUpstreamCheck(['--offline', '--repo', repo, '--base', 'deadbeef', '--ref', baseSha])
    assert.equal(rBadSha.exitCode, 2)
    assert.equal(rBadSha.report.error.code, 'INVALID_SHA')

    const rTraversal = await runUpstreamCheck([
      '--offline', '--repo', repo, '--base', baseSha, '--ref', baseSha, '--json', '../escape.json',
    ])
    assert.equal(rTraversal.exitCode, 2)
    assert.equal(rTraversal.report.error.code, 'UNSAFE_OUTPUT_PATH')

    const realTarget = join(work, 'real-target.json')
    writeFileSync(realTarget, '{}')
    const linkPath = join(work, 'symlink-out.json')
    symlinkSync(realTarget, linkPath)
    const rSymlink = await runUpstreamCheck([
      '--offline', '--repo', repo, '--base', baseSha, '--ref', baseSha, '--json', linkPath,
    ])
    assert.equal(rSymlink.exitCode, 2)
    assert.equal(rSymlink.report.error.code, 'UNSAFE_OUTPUT_PATH')
  })

  // 11 & 12. HTTP API fixture: truncated tree -> incomplete (exit 2), HTTP 429/5xx retry + network error -> exit 2
  const shaA = 'a'.repeat(64)
  const shaB = 'b'.repeat(64)
  let retryHits = 0
  const server = createServer((req, res) => {
    const u = req.url || ''
    if (u.includes('/retry-fail/')) {
      retryHits++
      res.writeHead(retryHits === 1 ? 429 : 503, { 'Retry-After': '0' })
      res.end('rate limited')
      return
    }
    if (u.includes('/truncated-case/')) {
      if (u.includes(`/commits/${shaA}`)) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ sha: shaA, commit: { tree: { sha: '1'.repeat(64) } } }))
        return
      }
      if (u.includes(`/commits/${shaB}`)) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ sha: shaB, commit: { tree: { sha: '2'.repeat(64) } } }))
        return
      }
      if (u.includes('/git/trees/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ sha: '2'.repeat(64), truncated: true, tree: [] }))
        return
      }
      res.writeHead(404)
      res.end('{}')
      return
    }
    res.writeHead(404)
    res.end('{}')
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port

  try {
    await test('truncated API tree returns incomplete and exit code 2', async () => {
      const r = await runUpstreamCheck([
        '--transport', 'api',
        '--api-base', `http://127.0.0.1:${port}/truncated-case`,
        '--base', shaA,
        '--ref', shaB,
        '--max-retries', '1',
        '--retry-delay-ms', '10',
      ])
      assert.equal(r.exitCode, 2)
      assert.equal(r.report.completeness.status, 'incomplete')
      assert.equal(r.report.completeness.truncated, true)
    })

    await test('HTTP 429/5xx bounded retry exhausts cleanly with exit code 2', async () => {
      retryHits = 0
      const r = await runUpstreamCheck([
        '--transport', 'api',
        '--api-base', `http://127.0.0.1:${port}/retry-fail`,
        '--base', shaA,
        '--ref', shaB,
        '--max-retries', '2',
        '--retry-delay-ms', '10',
      ])
      assert.equal(r.exitCode, 2)
      assert.equal(retryHits, 3) // 1 initial + 2 retries
      assert.equal(r.report.error.code, 'HTTP_RETRY_EXHAUSTED')
    })

    await test('network failure (unreachable port) exits with code 2', async () => {
      const r = await runUpstreamCheck([
        '--transport', 'api',
        '--api-base', 'http://127.0.0.1:1',
        '--base', shaA,
        '--ref', shaB,
        '--max-retries', '1',
        '--retry-delay-ms', '10',
      ])
      assert.equal(r.exitCode, 2)
      assert.equal(r.report.error.code, 'NETWORK_ERROR')
    })
  } finally {
    server.close()
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}

console.log(`upstream tests: ${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
