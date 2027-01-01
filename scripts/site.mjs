import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {mergeHistory} from './history.mjs'

function parseArgs(argv) {
  const opts = {
    report: 'dist/report.json',
    history: 'dist/history.json',
    upstream: 'dist/upstream.json',
    outDir: 'dist',
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--report') opts.report = argv[++i]
    else if (a === '--history') opts.history = argv[++i]
    else if (a === '--upstream') opts.upstream = argv[++i]
    else if (a === '--out') opts.outDir = argv[++i]
    else throw new Error(`Unknown argument: ${a}`)
  }
  return opts
}

function safeJsonForHtml(obj) {
  return JSON.stringify(obj)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
}

const opts = parseArgs(process.argv.slice(2))
mkdirSync(opts.outDir, {recursive: true})

const report = JSON.parse(readFileSync(opts.report, 'utf8'))
let history = null
if (opts.history && existsSync(opts.history)) {
  try {
    history = JSON.parse(readFileSync(opts.history, 'utf8'))
  } catch {
    history = null
  }
}
if (!history || !Array.isArray(history.entries) || history.entries.length === 0) {
  history = mergeHistory(null, report)
}

let upstream = null
if (opts.upstream && existsSync(opts.upstream)) {
  try {
    upstream = JSON.parse(readFileSync(opts.upstream, 'utf8'))
  } catch {
    upstream = null
  }
}

const html = readFileSync('site/index.html', 'utf8')
  .replace('__REPORT__', () => safeJsonForHtml(report))
  .replace('__HISTORY__', () => safeJsonForHtml(history))
  .replace('__UPSTREAM__', () => safeJsonForHtml(upstream))

writeFileSync(join(opts.outDir, 'index.html'), html)
copyFileSync('site/dashboard.js', join(opts.outDir, 'dashboard.js'))
writeFileSync(join(opts.outDir, '.nojekyll'), '')

const outHistoryPath = join(opts.outDir, 'history.json')
if (resolve(opts.history) !== resolve(outHistoryPath) || !existsSync(outHistoryPath)) {
  writeFileSync(outHistoryPath, JSON.stringify(history, null, 2) + '\n')
}
if (upstream && opts.upstream) {
  const outUpstreamPath = join(opts.outDir, 'upstream.json')
  if (resolve(opts.upstream) !== resolve(outUpstreamPath)) {
    writeFileSync(outUpstreamPath, JSON.stringify(upstream, null, 2) + '\n')
  }
}
