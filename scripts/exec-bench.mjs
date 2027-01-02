#!/usr/bin/env node
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { arch, cpus, platform, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

const TRACK_ORDER = [
  'lyren-native',
  'lmoon-native',
  'lmoon-js',
  'mooncakes-native',
  'mooncakes-js',
]

export function summarizeSamples(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error('samples must be a non-empty array')
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const n = sorted.length
  const mid = Math.floor(n / 2)
  const median = n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  const p90Idx = Math.min(n - 1, Math.ceil(0.9 * n) - 1)
  return {
    samples: samples.map((v) => Number(v.toFixed(3))),
    sampleCount: n,
    median: Number(median.toFixed(3)),
    p90: Number(sorted[p90Idx].toFixed(3)),
    min: Number(sorted[0].toFixed(3)),
    max: Number(sorted[n - 1].toFixed(3)),
  }
}

export function buildInterleavedSchedule(trackKeys, rounds) {
  if (!Array.isArray(trackKeys) || trackKeys.length === 0) return []
  const schedule = []
  for (let r = 0; r < rounds; r++) {
    const offset = r % trackKeys.length
    const rotated = []
    for (let i = 0; i < trackKeys.length; i++) {
      rotated.push(trackKeys[(i + offset) % trackKeys.length])
    }
    schedule.push(rotated)
  }
  return schedule
}

export function normalizeTrackOutput(stdout, trackKey) {
  if (typeof stdout !== 'string') return ''
  if (trackKey === 'lyren-native') {
    if (stdout === 'value ()\n') return ''
    if (stdout.endsWith('\nvalue ()\n')) {
      return stdout.slice(0, -'value ()\n'.length)
    }
  }
  return stdout
}

export function verifyOutput(actual, expected, label = 'track') {
  const normalized = normalizeTrackOutput(actual, label)
  if (normalized === expected) return { ok: true, reason: null }
  return {
    ok: false,
    reason: `${label}: output mismatch (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`,
  }
}

export function computeSpeedRatios(tracks) {
  const ready = (k) => {
    const t = tracks?.[k]
    return (
      t &&
      t.status === 'pass' &&
      t.outputMatched === true &&
      typeof t.execMedianMs === 'number' &&
      t.execMedianMs > 0
    )
  }
  const ratio = (a, b) => (ready(a) && ready(b) ? Number((tracks[a].execMedianMs / tracks[b].execMedianMs).toFixed(3)) : null)
  return {
    lmoonNativeOverMooncakesNative: ratio('lmoon-native', 'mooncakes-native'),
    lmoonNativeOverLyrenNative: ratio('lmoon-native', 'lyren-native'),
    lmoonJsOverMooncakesJs: ratio('lmoon-js', 'mooncakes-js'),
    lmoonJsOverLmoonNative: ratio('lmoon-js', 'lmoon-native'),
  }
}

export function runNegativeControlTranspile(transpileFn) {
  const invalidInput = 'let broken :='
  const output = transpileFn(invalidInput)
  if (typeof output !== 'string' || !output.startsWith('ERROR ')) {
    throw new Error(`Negative control failed: invalid Lyren did not return ERROR prefix (got ${JSON.stringify(output)})`)
  }
  return {
    status: 'pass',
    input: invalidInput,
    diagnostic: output,
  }
}

function runCmd(cmd, args, opts = {}) {
  const start = performance.now()
  const res = spawnSync(cmd, args, {
    encoding: opts.binary ? undefined : 'utf8',
    timeout: opts.timeout ?? 120000,
    maxBuffer: opts.maxBuffer ?? 32 * 1024 * 1024,
    cwd: opts.cwd,
    env: opts.env,
  })
  const elapsedMs = performance.now() - start
  return { res, elapsedMs }
}

function detectLyren() {
  const explicit = process.env.LMOON_LYREN_BIN
  const candidates = explicit ? [explicit] : ['lyr']
  for (const bin of candidates) {
    const { res } = runCmd(bin, ['--version'], { timeout: 10000 })
    if (!res.error && res.status === 0) {
      const version = (res.stdout || res.stderr || '').trim().split('\n')[0] || 'unknown'
      return { available: true, bin, version, reason: null }
    }
    if (explicit && existsSync(explicit)) {
      let version = 'installed'
      for (const vp of [join(dirname(explicit), 'VERSION'), join(dirname(explicit), '..', 'VERSION')]) {
        if (existsSync(vp)) {
          version = readFileSync(vp, 'utf8').trim().replace(/\s+/g, ' ')
          break
        }
      }
      return { available: true, bin, version, reason: null }
    }
  }
  return {
    available: false,
    bin: null,
    version: null,
    reason: explicit
      ? `LMOON_LYREN_BIN (${explicit}) not executable`
      : 'lyr compiler not installed on PATH (set LMOON_LYREN_BIN to enable lyren-native track)',
  }
}

function buildLyrenNative(lyrenInfo, srcPath, workDir, id) {
  if (!lyrenInfo.available) {
    return { status: 'not_run', reason: lyrenInfo.reason }
  }
  const absSrc = resolve(srcPath)
  const buildDir = join(workDir, `lyren_build_${id}`)
  mkdirSync(buildDir, { recursive: true })
  const attempt = runCmd(lyrenInfo.bin, ['build', absSrc], { cwd: buildDir, timeout: 120000 })
  const combined = `${attempt.res.stdout || ''}\n${attempt.res.stderr || ''}`
  if (!attempt.res.error && attempt.res.status === 0) {
    const m = combined.match(/Built\s+(\S+)/)
    if (m) {
      const builtPath = resolve(buildDir, m[1])
      if (existsSync(builtPath)) {
        chmodSync(builtPath, 0o755)
        return {
          status: 'built',
          buildMs: Number(attempt.elapsedMs.toFixed(3)),
          binaryBytes: statSync(builtPath).size,
          cmd: builtPath,
          args: [],
        }
      }
    }
  }
  return {
    status: 'blocked',
    reason: `lyr build failed: ${combined.trim().slice(0, 400) || attempt.res.error?.message || 'unknown error'}`,
  }
}

function buildLmoonTracks(transpileFn, srcPath, workDir, workloadId) {
  const src = readFileSync(srcPath, 'utf8')
  const t0 = performance.now()
  const generated = transpileFn(src)
  const transpileMs = Number((performance.now() - t0).toFixed(3))
  if (generated.startsWith('ERROR ')) {
    const err = { status: 'failed', reason: `lmoon transpile failed: ${generated}`, transpileMs }
    return { 'lmoon-native': err, 'lmoon-js': err }
  }
  const pkgDir = join(workDir, `lmoon_${workloadId}`)
  mkdirSync(pkgDir, { recursive: true })
  writeFileSync(join(pkgDir, 'moon.mod'), 'name = "lmoon_bench_gen"\n')
  writeFileSync(join(pkgDir, 'moon.pkg'), 'pkgtype(kind: "executable")\n')
  writeFileSync(join(pkgDir, 'main.mbt'), generated)

  const out = {}
  for (const target of ['native', 'js']) {
    const key = `lmoon-${target}`
    const { res, elapsedMs } = runCmd('moon', ['build', '--target', target, '--release'], { cwd: pkgDir })
    if (res.error || res.status !== 0) {
      out[key] = {
        status: 'failed',
        transpileMs,
        reason: `moon build --target ${target} --release failed: ${(res.stderr || res.stdout || res.error?.message || '').trim().slice(0, 400)}`,
      }
      continue
    }
    const artifact = target === 'native'
      ? join(pkgDir, '_build/native/release/build/lmoon_bench_gen.exe')
      : join(pkgDir, '_build/js/release/build/lmoon_bench_gen.js')
    if (!existsSync(artifact)) {
      out[key] = {
        status: 'failed',
        transpileMs,
        reason: `expected build artifact missing: ${artifact}`,
      }
      continue
    }
    out[key] = {
      status: 'built',
      transpileMs,
      buildMs: Number(elapsedMs.toFixed(3)),
      binaryBytes: statSync(artifact).size,
      cmd: target === 'native' ? artifact : process.execPath,
      args: target === 'native' ? [] : [artifact],
    }
  }
  return out
}

function prepareMooncakesWorkspace(workDir) {
  const mcDir = join(workDir, 'mooncakes')
  cpSync('bench/exec/mooncakes', mcDir, { recursive: true })
  const { res } = runCmd('moon', ['update'], { cwd: mcDir, timeout: 120000 })
  if (res.error || res.status !== 0) {
    return {
      ok: false,
      dir: mcDir,
      reason: `moon update failed (mooncakes registry unavailable?): ${(res.stderr || res.stdout || res.error?.message || '').trim().slice(0, 400)}`,
    }
  }
  return { ok: true, dir: mcDir, reason: null }
}

function buildMooncakesTracks(mcWorkspace, pkgName) {
  if (!mcWorkspace.ok) {
    const blocked = { status: 'blocked', reason: mcWorkspace.reason }
    return { 'mooncakes-native': blocked, 'mooncakes-js': blocked }
  }
  const out = {}
  for (const target of ['native', 'js']) {
    const key = `mooncakes-${target}`
    const { res, elapsedMs } = runCmd(
      'moon',
      ['build', '--target', target, '--release', pkgName],
      { cwd: mcWorkspace.dir }
    )
    if (res.error || res.status !== 0) {
      out[key] = {
        status: 'blocked',
        reason: `moon build --target ${target} --release ${pkgName} failed: ${(res.stderr || res.stdout || res.error?.message || '').trim().slice(0, 400)}`,
      }
      continue
    }
    const ext = target === 'native' ? 'exe' : 'js'
    const artifact = join(mcWorkspace.dir, `_build/${target}/release/build/${pkgName}/${pkgName}.${ext}`)
    if (!existsSync(artifact)) {
      out[key] = {
        status: 'blocked',
        reason: `expected build artifact missing: ${artifact}`,
      }
      continue
    }
    out[key] = {
      status: 'built',
      buildMs: Number(elapsedMs.toFixed(3)),
      binaryBytes: statSync(artifact).size,
      cmd: target === 'native' ? artifact : process.execPath,
      args: target === 'native' ? [] : [artifact],
    }
  }
  return out
}

function measureInterleaved(builtTracks, expectedStdout, warmupRuns, sampleCount) {
  const results = {}
  const readyKeys = []

  for (const key of TRACK_ORDER) {
    const t = builtTracks[key]
    if (!t || t.status !== 'built') {
      results[key] = {
        target: key.endsWith('-js') ? 'js' : 'native',
        status: t?.status || 'not_run',
        reason: t?.reason || 'not built',
        outputMatched: false,
        transpileMs: t?.transpileMs ?? null,
        buildMs: t?.buildMs ?? null,
        binaryBytes: t?.binaryBytes ?? null,
        execMedianMs: null,
        execP90Ms: null,
        execMinMs: null,
        execMaxMs: null,
        samples: [],
      }
      continue
    }
    // Pre-measurement exact stdout verification
    const probe = runCmd(t.cmd, t.args, { timeout: 60000 })
    if (probe.res.error || probe.res.status !== 0) {
      results[key] = {
        target: key.endsWith('-js') ? 'js' : 'native',
        status: 'failed',
        reason: `execution failed (exit=${probe.res.status}): ${(probe.res.stderr || probe.res.error?.message || '').trim().slice(0, 300)}`,
        outputMatched: false,
        transpileMs: t.transpileMs ?? null,
        buildMs: t.buildMs,
        binaryBytes: t.binaryBytes,
        execMedianMs: null,
        execP90Ms: null,
        execMinMs: null,
        execMaxMs: null,
        samples: [],
      }
      continue
    }
    const check = verifyOutput(probe.res.stdout, expectedStdout, key)
    if (!check.ok) {
      results[key] = {
        target: key.endsWith('-js') ? 'js' : 'native',
        status: 'failed',
        reason: check.reason,
        outputMatched: false,
        transpileMs: t.transpileMs ?? null,
        buildMs: t.buildMs,
        binaryBytes: t.binaryBytes,
        execMedianMs: null,
        execP90Ms: null,
        execMinMs: null,
        execMaxMs: null,
        samples: [],
      }
      continue
    }
    readyKeys.push(key)
  }

  // Warmup rounds (interleaved)
  for (const round of buildInterleavedSchedule(readyKeys, warmupRuns)) {
    for (const key of round) {
      const t = builtTracks[key]
      const r = runCmd(t.cmd, t.args, { timeout: 60000 })
      const check = verifyOutput(r.res.stdout, expectedStdout, key)
      if (r.res.error || r.res.status !== 0 || !check.ok) {
        throw new Error(`Warmup verification failed on ${key}: ${check.reason || r.res.stderr || r.res.error?.message}`)
      }
    }
  }

  // Timed samples (rotated interleaved)
  const sampleMap = Object.fromEntries(readyKeys.map((k) => [k, []]))
  for (const round of buildInterleavedSchedule(readyKeys, sampleCount)) {
    for (const key of round) {
      const t = builtTracks[key]
      const r = runCmd(t.cmd, t.args, { timeout: 60000 })
      if (r.res.error || r.res.status !== 0) {
        throw new Error(`Sample execution failed on ${key}: ${r.res.stderr || r.res.error?.message}`)
      }
      const check = verifyOutput(r.res.stdout, expectedStdout, key)
      if (!check.ok) throw new Error(check.reason)
      sampleMap[key].push(r.elapsedMs)
    }
  }

  for (const key of readyKeys) {
    const t = builtTracks[key]
    const stats = summarizeSamples(sampleMap[key])
    results[key] = {
      target: key.endsWith('-js') ? 'js' : 'native',
      status: 'pass',
      reason: null,
      outputMatched: true,
      transpileMs: t.transpileMs ?? null,
      buildMs: t.buildMs,
      binaryBytes: t.binaryBytes,
      execMedianMs: stats.median,
      execP90Ms: stats.p90,
      execMinMs: stats.min,
      execMaxMs: stats.max,
      samples: stats.samples,
    }
  }

  return results
}

async function main() {
  const spec = JSON.parse(readFileSync('bench/exec/workloads.json', 'utf8'))
  const { transpile } = await import('../_build/js/release/build/lmoon.js')

  const negTranspile = runNegativeControlTranspile(transpile)
  const negMismatch = verifyOutput('wrong\n', 'expected\n', 'negative-control')
  if (negMismatch.ok) throw new Error('Negative control failed: mismatch guard accepted wrong output')

  const lyrenInfo = detectLyren()
  const moonVer = spawnSync('moon', ['version'], { encoding: 'utf8' }).stdout.split('\n')[0].split(' (')[0]
  const tmp = mkdtempSync(join(tmpdir(), 'lmoon-exec-bench-'))
  let hadFailure = false

  try {
    const mcWorkspace = prepareMooncakesWorkspace(tmp)

    // Negative control: process spawn overhead floor
    const noopBuilt = {
      'lyren-native': buildLyrenNative(lyrenInfo, spec.noop.lyrenFile, tmp, 'noop'),
      ...buildLmoonTracks(transpile, spec.noop.lyrenFile, tmp, 'noop'),
      ...buildMooncakesTracks(mcWorkspace, spec.noop.mooncakesPackage),
    }
    const noopResults = measureInterleaved(
      noopBuilt,
      spec.noop.expectedStdout,
      spec.warmupRuns,
      spec.sampleCount
    )

    const workloads = []
    for (const w of spec.workloads) {
      const built = {
        'lyren-native': buildLyrenNative(lyrenInfo, w.lyrenFile, tmp, w.id),
        ...buildLmoonTracks(transpile, w.lyrenFile, tmp, w.id),
        ...buildMooncakesTracks(mcWorkspace, w.mooncakesPackage),
      }
      const tracks = measureInterleaved(built, w.expectedStdout, spec.warmupRuns, spec.sampleCount)
      for (const [k, v] of Object.entries(tracks)) {
        if (v.status === 'failed') hadFailure = true
        console.log(
          `EXEC_BENCH ${w.id} ${k} status=${v.status} target=${v.target} ` +
          `buildMs=${v.buildMs ?? '-'} execMedianMs=${v.execMedianMs ?? '-'} ` +
          `execP90Ms=${v.execP90Ms ?? '-'} matched=${v.outputMatched}` +
          (v.reason ? ` reason=${JSON.stringify(v.reason)}` : '')
        )
      }
      workloads.push({
        id: w.id,
        name: w.name,
        category: w.category,
        algorithm: w.algorithm,
        inputDescription: w.inputDescription,
        inputSize: w.inputSize,
        iterations: w.iterations,
        lyrenFile: w.lyrenFile,
        mooncakesRef: w.mooncakesRef,
        expectedStdout: w.expectedStdout,
        tracks,
        ratios: computeSpeedRatios(tracks),
      })
    }

    const output = {
      schemaVersion: 1,
      date: new Date().toISOString(),
      methodology: {
        warmupRuns: spec.warmupRuns,
        sampleCount: spec.sampleCount,
        scheduling: 'rotated-interleaved',
        compileAndExecSeparated: true,
        exactStdoutAssertedPerSample: true,
        lyrenRuntimeEpilogueNote: 'lyren-native strips trailing "value ()\\n" runtime epilogue before exact payload comparison',
      },
      environment: {
        cpu: cpus()[0]?.model || 'unknown',
        os: `${platform()} ${arch()}`,
        moon: moonVer,
        node: process.version,
        lyren: lyrenInfo,
      },
      negativeControls: {
        untranslatableInput: negTranspile,
        outputMismatchGuard: { status: 'pass', rejectedSample: negMismatch.reason },
        spawnOverhead: noopResults,
      },
      workloads,
    }

    mkdirSync('dist', { recursive: true })
    writeFileSync('dist/exec-bench.json', JSON.stringify(output, null, 2) + '\n')
    console.log('EXEC_BENCH_DONE dist/exec-bench.json')
    if (hadFailure) {
      throw new Error('One or more execution benchmark tracks failed verification')
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.stack || err.message)
    process.exit(1)
  })
}
