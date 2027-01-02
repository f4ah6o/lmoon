#!/usr/bin/env node
import {
  readFileSync,
  readdirSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  openSync,
  writeSync,
  closeSync,
  renameSync,
  constants as fsConstants,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, basename, join, resolve, sep, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULT_RULES_PATH = join(SCRIPT_DIR, 'upstream-rules.json')
const SHA256_RE = /^[0-9a-f]{64}$/
const CATEGORY_IDS = [
  'spec',
  'syntax_types_semantics_runtime',
  'std',
  'examples_oracles',
  'tests',
  'other',
]

class UpstreamCheckError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function cmpCodePoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function gitBlobSha256(bytes) {
  return createHash('sha256')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex')
}

export function validateRef(ref, label = '--ref') {
  if (typeof ref !== 'string' || !ref.length || ref.length > 256) {
    throw new UpstreamCheckError('INVALID_REF', `${label} must be a non-empty ref string`)
  }
  if (
    ref.startsWith('-') ||
    /[\x00-\x1f\x7f\s\\]/.test(ref) ||
    ref.includes('..') ||
    ref.includes('@{') ||
    ref.endsWith('.') ||
    ref.endsWith('.lock') ||
    ref.startsWith('/') ||
    ref.endsWith('/') ||
    ref.includes('//')
  ) {
    throw new UpstreamCheckError('INVALID_REF', `Unsafe or malformed ${label}: ${ref}`)
  }
  return ref
}

export function validateSha256(sha, label = '--base') {
  if (typeof sha !== 'string' || !SHA256_RE.test(sha)) {
    throw new UpstreamCheckError('INVALID_SHA', `${label} must be a 64-character lowercase SHA-256 hex commit ID`)
  }
  return sha
}

export function validateOutputPath(outPath) {
  if (typeof outPath !== 'string' || !outPath.length || outPath.includes('\0')) {
    throw new UpstreamCheckError('UNSAFE_OUTPUT_PATH', 'Invalid --json output path')
  }
  const resolved = resolve(outPath)
  if (
    resolved === '/dev' ||
    resolved.startsWith('/dev/') ||
    resolved === '/proc' ||
    resolved.startsWith('/proc/') ||
    resolved === '/sys' ||
    resolved.startsWith('/sys/')
  ) {
    throw new UpstreamCheckError('UNSAFE_OUTPUT_PATH', `Refusing to write to system path: ${outPath}`)
  }
  // Reject relative traversal above cwd when relative path contains '..'
  if (!isAbsolute(outPath) && outPath.split(/[\\/]/).includes('..')) {
    throw new UpstreamCheckError('UNSAFE_OUTPUT_PATH', `Refusing relative path traversal in --json: ${outPath}`)
  }
  // Walk all existing ancestors and target itself to reject symlinks (including dangling symlinks)
  const parts = resolved.split(sep)
  let current = parts[0] === '' ? sep : parts[0]
  for (let i = 1; i < parts.length; i++) {
    if (!parts[i]) continue
    current = current === sep ? sep + parts[i] : current + sep + parts[i]
    let st
    try {
      st = lstatSync(current)
    } catch {
      break
    }
    if (st.isSymbolicLink()) {
      throw new UpstreamCheckError('UNSAFE_OUTPUT_PATH', `Refusing to write through symlink: ${current}`)
    }
    if (i === parts.length - 1 && st.isDirectory()) {
      throw new UpstreamCheckError('UNSAFE_OUTPUT_PATH', `Output path is a directory: ${outPath}`)
    }
  }
  return resolved
}

function writeJsonAtomic(outPath, payload) {
  const resolved = validateOutputPath(outPath)
  const dir = dirname(resolved)
  mkdirSync(dir, { recursive: true })
  // Re-verify parent dir is not a symlink after mkdir
  if (lstatSync(dir).isSymbolicLink()) {
    throw new UpstreamCheckError('UNSAFE_OUTPUT_PATH', `Parent directory is a symlink: ${dir}`)
  }
  const tmpName = `.${basename(resolved)}.tmp.${process.pid}.${Date.now()}`
  const tmpPath = join(dir, tmpName)
  const text = JSON.stringify(payload, null, 2) + '\n'
  const flags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    fsConstants.O_EXCL |
    (fsConstants.O_NOFOLLOW || 0)
  const fd = openSync(tmpPath, flags, 0o644)
  try {
    writeSync(fd, text, 0, 'utf8')
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(tmpPath, resolved)
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true })
    } catch {}
    throw err
  }
}

export function parseArgs(argv) {
  const opts = {
    base: null,
    ref: null,
    jsonPath: null,
    failOnChange: false,
    offline: false,
    repo: null,
    corpusDir: 'corpus',
    rulesPath: DEFAULT_RULES_PATH,
    apiBase: null,
    transport: 'auto',
    maxRetries: 3,
    retryDelayMs: 500,
    maxTreeRequests: 500,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new UpstreamCheckError('INVALID_ARGS', `Missing value for ${arg}`)
      }
      return argv[++i]
    }
    if (arg === '--base') opts.base = next()
    else if (arg === '--ref') opts.ref = next()
    else if (arg === '--json') opts.jsonPath = next()
    else if (arg === '--fail-on-change') opts.failOnChange = true
    else if (arg === '--offline') opts.offline = true
    else if (arg === '--repo') opts.repo = next()
    else if (arg === '--corpus') opts.corpusDir = next()
    else if (arg === '--rules') opts.rulesPath = next()
    else if (arg === '--api-base') opts.apiBase = next()
    else if (arg === '--transport') opts.transport = next()
    else if (arg === '--max-retries') opts.maxRetries = Number(next())
    else if (arg === '--retry-delay-ms') opts.retryDelayMs = Number(next())
    else if (arg === '--max-tree-requests') opts.maxTreeRequests = Number(next())
    else if (arg === '--help' || arg === '-h') opts.help = true
    else throw new UpstreamCheckError('INVALID_ARGS', `Unknown argument: ${arg}`)
  }
  if (!['auto', 'git', 'api'].includes(opts.transport)) {
    throw new UpstreamCheckError('INVALID_ARGS', `Invalid --transport: ${opts.transport}`)
  }
  if (!Number.isInteger(opts.maxRetries) || opts.maxRetries < 0 || opts.maxRetries > 10) {
    throw new UpstreamCheckError('INVALID_ARGS', 'Invalid --max-retries')
  }
  if (!Number.isFinite(opts.retryDelayMs) || opts.retryDelayMs < 0 || opts.retryDelayMs > 60000) {
    throw new UpstreamCheckError('INVALID_ARGS', 'Invalid --retry-delay-ms')
  }
  if (!Number.isInteger(opts.maxTreeRequests) || opts.maxTreeRequests < 1 || opts.maxTreeRequests > 5000) {
    throw new UpstreamCheckError('INVALID_ARGS', 'Invalid --max-tree-requests')
  }
  if (opts.offline && !opts.repo) {
    throw new UpstreamCheckError('INVALID_ARGS', '--offline requires --repo <local-mirror>')
  }
  if (opts.offline && opts.apiBase) {
    throw new UpstreamCheckError('INVALID_ARGS', '--offline cannot be combined with --api-base')
  }
  if (opts.jsonPath) validateOutputPath(opts.jsonPath)
  return opts
}

function runGit(args, options = {}) {
  const safeArgs = [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.fsmonitor=false',
    '-c', 'core.autocrlf=false',
    '-c', 'credential.helper=',
    ...args,
  ]
  const res = spawnSync('git', safeArgs, {
    cwd: options.cwd,
    encoding: options.encoding ?? 'utf8',
    maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
    timeout: options.timeout ?? 120000,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: 'echo',
      LC_ALL: 'C',
    },
  })
  return res
}

function parseLsTreeZ(buf) {
  const map = new Map()
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf)
  if (!text.length) return map
  const records = text.split('\0')
  for (const rec of records) {
    if (!rec) continue
    const tab = rec.indexOf('\t')
    if (tab === -1) continue
    const meta = rec.slice(0, tab).split(' ')
    if (meta.length < 3) continue
    const [mode, type, oid] = meta
    const path = rec.slice(tab + 1)
    if (type === 'blob' || type === 'commit') {
      map.set(path, { oid, mode, type })
    }
  }
  return map
}

function determineGitHistoryRelation(repoDir, baseSha, headSha) {
  if (baseSha === headSha) return 'identical'
  const r1 = runGit(['--git-dir', repoDir, 'merge-base', '--is-ancestor', baseSha, headSha])
  if (r1.status === 0) return 'ancestor'
  const r2 = runGit(['--git-dir', repoDir, 'merge-base', '--is-ancestor', headSha, baseSha])
  if (r2.status === 0) return 'behind'
  const r3 = runGit(['--git-dir', repoDir, 'merge-base', baseSha, headSha])
  if (r3.status === 0 && r3.stdout.trim()) return 'diverged'
  return 'unrelated'
}

function inspectLocalGitRepo(repoPath, baseSha, headRef) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(repoPath)) {
    throw new UpstreamCheckError('INVALID_REPO', '--offline requires a local filesystem path, not a URL')
  }
  const absRepo = resolve(repoPath)
  if (!existsSync(absRepo)) {
    throw new UpstreamCheckError('REPO_NOT_FOUND', `Local mirror not found: ${repoPath}`)
  }
  // Support both bare repo and working tree repo
  const revParseDir = runGit(['-C', absRepo, 'rev-parse', '--absolute-git-dir'])
  if (revParseDir.status !== 0) {
    throw new UpstreamCheckError('INVALID_REPO', `Not a git repository: ${repoPath}`)
  }
  const gitDir = revParseDir.stdout.trim()
  const fmt = runGit(['--git-dir', gitDir, 'rev-parse', '--show-object-format'])
  if (fmt.status !== 0 || fmt.stdout.trim() !== 'sha256') {
    throw new UpstreamCheckError(
      'INVALID_HASH_FORMAT',
      `Expected SHA-256 git repository, got: ${fmt.stdout.trim() || fmt.stderr.trim()}`
    )
  }
  const resolvedBase = runGit(['--git-dir', gitDir, 'rev-parse', '--verify', `${baseSha}^{commit}`])
  if (resolvedBase.status !== 0 || !SHA256_RE.test(resolvedBase.stdout.trim())) {
    throw new UpstreamCheckError('COMMIT_NOT_FOUND', `Base commit not found in local mirror: ${baseSha}`)
  }
  const resolvedHead = runGit(['--git-dir', gitDir, 'rev-parse', '--verify', `${headRef}^{commit}`])
  if (resolvedHead.status !== 0 || !SHA256_RE.test(resolvedHead.stdout.trim())) {
    throw new UpstreamCheckError('REF_NOT_FOUND', `Head ref not found in local mirror: ${headRef}`)
  }
  const headSha = resolvedHead.stdout.trim()
  const baseTreeSha = runGit(['--git-dir', gitDir, 'rev-parse', `${baseSha}^{tree}`]).stdout.trim()
  const headTreeSha = runGit(['--git-dir', gitDir, 'rev-parse', `${headSha}^{tree}`]).stdout.trim()

  const baseTreeRes = runGit(['--git-dir', gitDir, 'ls-tree', '-r', '-z', baseSha], { encoding: 'buffer' })
  if (baseTreeRes.status !== 0) {
    throw new UpstreamCheckError('TREE_READ_FAILED', `Failed to read base tree: ${baseTreeRes.stderr}`)
  }
  const headTreeRes = runGit(['--git-dir', gitDir, 'ls-tree', '-r', '-z', headSha], { encoding: 'buffer' })
  if (headTreeRes.status !== 0) {
    throw new UpstreamCheckError('TREE_READ_FAILED', `Failed to read head tree: ${headTreeRes.stderr}`)
  }

  const baseFiles = parseLsTreeZ(baseTreeRes.stdout)
  const headFiles = parseLsTreeZ(headTreeRes.stdout)
  const historyRelation = determineGitHistoryRelation(gitDir, baseSha, headSha)

  const readBlob = (oid) => {
    const res = runGit(['--git-dir', gitDir, 'cat-file', 'blob', oid])
    if (res.status !== 0) return null
    return res.stdout
  }

  return {
    transport: 'git-offline',
    baseSha,
    baseTreeSha,
    headSha,
    headTreeSha,
    baseFiles,
    headFiles,
    historyRelation,
    completeness: {
      status: 'complete',
      reason: null,
      truncated: false,
      totalFilesBase: baseFiles.size,
      totalFilesHead: headFiles.size,
    },
    readBlob,
    cleanup: () => {},
  }
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms))
}

async function inspectRemoteGitBare(repoSlug, baseSha, headRef, opts) {
  const remoteUrl = `https://github.com/${repoSlug}.git`
  const tempDir = mkdtempSync(join(tmpdir(), 'lmoon-upstream-sha256-'))
  const cleanup = () => {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {}
  }

  try {
    const init = runGit(['init', '--bare', '--object-format=sha256', tempDir])
    if (init.status !== 0) {
      throw new UpstreamCheckError('GIT_INIT_FAILED', `Failed to init bare SHA-256 repo: ${init.stderr}`)
    }
    runGit(['--git-dir', tempDir, 'remote', 'add', 'origin', remoteUrl])

    // Resolve headRef ONCE to a full 64-char SHA-256 commit ID
    let headSha = headRef
    if (!SHA256_RE.test(headRef)) {
      let lsOut = null
      let lastErr = ''
      for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
        const ls = runGit([
          '--git-dir', tempDir,
          'ls-remote', 'origin',
          `refs/heads/${headRef}`,
          `refs/tags/${headRef}`,
          `refs/tags/${headRef}^{}`,
          headRef,
        ])
        if (ls.status === 0) {
          lsOut = ls.stdout
          break
        }
        lastErr = ls.stderr || ls.stdout || 'ls-remote failed'
        if (attempt < opts.maxRetries) await sleep(opts.retryDelayMs * (attempt + 1))
      }
      if (lsOut === null) {
        throw new UpstreamCheckError('NETWORK_ERROR', `Failed to resolve ref ${headRef}: ${lastErr.trim()}`)
      }
      const refs = new Map()
      for (const line of lsOut.split('\n')) {
        const parts = line.trim().split(/\s+/)
        if (parts.length === 2 && SHA256_RE.test(parts[0])) {
          refs.set(parts[1], parts[0])
        }
      }
      headSha =
        refs.get(`refs/heads/${headRef}`) ||
        refs.get(`refs/tags/${headRef}^{}`) ||
        refs.get(`refs/tags/${headRef}`) ||
        refs.get(headRef) ||
        null
      if (!headSha) {
        throw new UpstreamCheckError('REF_NOT_FOUND', `Ref not found on ${repoSlug}: ${headRef}`)
      }
    }

    const fetchTargets = baseSha === headSha ? [baseSha] : [baseSha, headSha]
    let fetched = false
    let lastFetchErr = ''
    for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
      // Partial clone (--filter=blob:none) downloads commits + trees without full blobs
      const f = runGit([
        '--git-dir', tempDir,
        'fetch', '--no-tags', '--filter=blob:none', 'origin', ...fetchTargets,
      ])
      if (f.status === 0) {
        fetched = true
        break
      }
      lastFetchErr = f.stderr || f.stdout || 'git fetch failed'
      // Fallback without filter on final attempt if filter unsupported
      if (attempt === opts.maxRetries) {
        const f2 = runGit(['--git-dir', tempDir, 'fetch', '--no-tags', 'origin', ...fetchTargets])
        if (f2.status === 0) {
          fetched = true
          break
        }
        lastFetchErr = f2.stderr || lastFetchErr
      } else {
        await sleep(opts.retryDelayMs * (attempt + 1))
      }
    }
    if (!fetched) {
      throw new UpstreamCheckError('NETWORK_ERROR', `Failed to fetch upstream commits: ${lastFetchErr.trim()}`)
    }

    const baseTreeSha = runGit(['--git-dir', tempDir, 'rev-parse', `${baseSha}^{tree}`]).stdout.trim()
    const headTreeSha = runGit(['--git-dir', tempDir, 'rev-parse', `${headSha}^{tree}`]).stdout.trim()
    const baseTreeRes = runGit(['--git-dir', tempDir, 'ls-tree', '-r', '-z', baseSha], { encoding: 'buffer' })
    const headTreeRes = runGit(['--git-dir', tempDir, 'ls-tree', '-r', '-z', headSha], { encoding: 'buffer' })
    if (baseTreeRes.status !== 0 || headTreeRes.status !== 0) {
      throw new UpstreamCheckError('TREE_READ_FAILED', 'Failed to list upstream trees from bare mirror')
    }

    const baseFiles = parseLsTreeZ(baseTreeRes.stdout)
    const headFiles = parseLsTreeZ(headTreeRes.stdout)
    const historyRelation = determineGitHistoryRelation(tempDir, baseSha, headSha)

    const readBlob = (oid) => {
      const res = runGit(['--git-dir', tempDir, 'cat-file', 'blob', oid])
      if (res.status !== 0) return null
      return res.stdout
    }

    return {
      transport: 'git-bare',
      baseSha,
      baseTreeSha,
      headSha,
      headTreeSha,
      baseFiles,
      headFiles,
      historyRelation,
      completeness: {
        status: 'complete',
        reason: null,
        truncated: false,
        totalFilesBase: baseFiles.size,
        totalFilesHead: headFiles.size,
      },
      readBlob,
      cleanup,
    }
  } catch (err) {
    cleanup()
    throw err
  }
}

async function fetchJsonWithRetry(url, opts) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'lmoon-upstream-check/1.0',
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (token && url.startsWith('https://api.github.com/')) {
    headers.Authorization = `Bearer ${token}`
  }

  let lastErr = null
  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) })
      if (res.ok) {
        return await res.json()
      }
      const retryable = res.status === 429 || (res.status >= 500 && res.status <= 599)
      if (!retryable) {
        const body = await res.text().catch(() => '')
        throw new UpstreamCheckError(
          res.status === 404 ? 'REF_NOT_FOUND' : 'HTTP_ERROR',
          `GitHub API returned HTTP ${res.status} for ${url}: ${body.slice(0, 200)}`
        )
      }
      lastErr = new UpstreamCheckError('HTTP_RETRY_EXHAUSTED', `GitHub API returned HTTP ${res.status} for ${url}`)
      if (attempt < opts.maxRetries) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const waitMs =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 30000)
            : opts.retryDelayMs * Math.pow(2, attempt)
        await sleep(waitMs)
      }
    } catch (err) {
      if (err instanceof UpstreamCheckError && err.code !== 'HTTP_RETRY_EXHAUSTED') {
        throw err
      }
      lastErr = err instanceof UpstreamCheckError
        ? err
        : new UpstreamCheckError('NETWORK_ERROR', `Network request failed for ${url}: ${err.message}`)
      if (attempt < opts.maxRetries) {
        await sleep(opts.retryDelayMs * Math.pow(2, attempt))
      }
    }
  }
  throw lastErr
}

async function fetchFullTreeViaApi(apiBase, repoSlug, treeSha, opts) {
  const baseUrl = apiBase.replace(/\/+$/, '')
  const url = `${baseUrl}/repos/${repoSlug}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`
  const data = await fetchJsonWithRetry(url, opts)
  if (!data || !Array.isArray(data.tree)) {
    return {
      files: new Map(),
      complete: false,
      truncated: true,
      reason: 'Tree API response missing tree array',
    }
  }
  if (!data.truncated) {
    const files = new Map()
    for (const entry of data.tree) {
      if (entry.type === 'blob' || entry.type === 'commit') {
        files.set(entry.path, { oid: entry.sha, mode: entry.mode || '100644', type: entry.type })
      }
    }
    return { files, complete: true, truncated: false, reason: null }
  }

  // Fallback: walk non-recursive subtrees when recursive=1 is truncated
  const files = new Map()
  const queue = [{ sha: treeSha, prefix: '' }]
  let requests = 0
  while (queue.length > 0) {
    if (requests >= opts.maxTreeRequests) {
      return {
        files,
        complete: false,
        truncated: true,
        reason: `Exceeded maxTreeRequests (${opts.maxTreeRequests}) while expanding truncated tree`,
      }
    }
    const { sha, prefix } = queue.shift()
    requests++
    const subUrl = `${baseUrl}/repos/${repoSlug}/git/trees/${encodeURIComponent(sha)}`
    const sub = await fetchJsonWithRetry(subUrl, opts)
    if (!sub || !Array.isArray(sub.tree) || sub.truncated) {
      return {
        files,
        complete: false,
        truncated: true,
        reason: `Subtree ${prefix || '/'} is still truncated by API`,
      }
    }
    for (const entry of sub.tree) {
      const fullPath = prefix ? `${prefix}/${entry.path}` : entry.path
      if (entry.type === 'tree') {
        queue.push({ sha: entry.sha, prefix: fullPath })
      } else if (entry.type === 'blob' || entry.type === 'commit') {
        files.set(fullPath, { oid: entry.sha, mode: entry.mode || '100644', type: entry.type })
      }
    }
  }
  return { files, complete: true, truncated: false, reason: null }
}

async function inspectViaGitHubApi(apiBase, repoSlug, baseSha, headRef, opts) {
  const baseUrl = apiBase.replace(/\/+$/, '')
  const baseCommit = await fetchJsonWithRetry(
    `${baseUrl}/repos/${repoSlug}/commits/${encodeURIComponent(baseSha)}`,
    opts
  )
  const headCommit = await fetchJsonWithRetry(
    `${baseUrl}/repos/${repoSlug}/commits/${encodeURIComponent(headRef)}`,
    opts
  )
  const resolvedBaseSha = baseCommit?.sha
  const resolvedHeadSha = headCommit?.sha
  if (!SHA256_RE.test(resolvedBaseSha || '') || !SHA256_RE.test(resolvedHeadSha || '')) {
    throw new UpstreamCheckError('INVALID_SHA', 'Commit API did not return 64-character SHA-256 IDs')
  }
  const baseTreeSha = baseCommit.commit?.tree?.sha
  const headTreeSha = headCommit.commit?.tree?.sha
  if (!baseTreeSha || !headTreeSha) {
    throw new UpstreamCheckError('TREE_READ_FAILED', 'Commit API response missing tree SHA')
  }

  const baseTree = await fetchFullTreeViaApi(baseUrl, repoSlug, baseTreeSha, opts)
  const headTree = await fetchFullTreeViaApi(baseUrl, repoSlug, headTreeSha, opts)

  let historyRelation = resolvedBaseSha === resolvedHeadSha ? 'identical' : 'unknown'
  if (historyRelation !== 'identical') {
    try {
      const cmp = await fetchJsonWithRetry(
        `${baseUrl}/repos/${repoSlug}/compare/${resolvedBaseSha}...${resolvedHeadSha}`,
        opts
      )
      if (cmp?.status === 'ahead') historyRelation = 'ancestor'
      else if (cmp?.status === 'behind') historyRelation = 'behind'
      else if (cmp?.status === 'diverged') historyRelation = 'diverged'
      else if (cmp?.status === 'identical') historyRelation = 'identical'
    } catch {
      historyRelation = 'unknown'
    }
  }

  const blobCache = new Map()
  const readBlobAsync = async (oid) => {
    if (blobCache.has(oid)) return blobCache.get(oid)
    try {
      const b = await fetchJsonWithRetry(
        `${baseUrl}/repos/${repoSlug}/git/blobs/${encodeURIComponent(oid)}`,
        opts
      )
      const content =
        b?.encoding === 'base64'
          ? Buffer.from(String(b.content || '').replace(/\s+/g, ''), 'base64').toString('utf8')
          : typeof b?.content === 'string'
            ? b.content
            : null
      blobCache.set(oid, content)
      return content
    } catch {
      return null
    }
  }

  const complete = baseTree.complete && headTree.complete
  return {
    transport: 'github-api',
    baseSha: resolvedBaseSha,
    baseTreeSha,
    headSha: resolvedHeadSha,
    headTreeSha,
    baseFiles: baseTree.files,
    headFiles: headTree.files,
    historyRelation,
    completeness: {
      status: complete ? 'complete' : 'incomplete',
      reason: baseTree.reason || headTree.reason || null,
      truncated: Boolean(baseTree.truncated || headTree.truncated),
      totalFilesBase: baseTree.files.size,
      totalFilesHead: headTree.files.size,
    },
    readBlobAsync,
    cleanup: () => {},
  }
}

export function classifyPath(path, rules) {
  for (const cat of rules.categories) {
    if (Array.isArray(cat.exact) && cat.exact.includes(path)) return cat.id
    if (Array.isArray(cat.prefixes)) {
      for (const prefix of cat.prefixes) {
        if (path.startsWith(prefix)) return cat.id
      }
    }
  }
  return 'other'
}

export function diffTrees(baseFiles, headFiles, rules) {
  const rawAdded = []
  const rawDeleted = []
  const modified = []

  const allPaths = new Set([...baseFiles.keys(), ...headFiles.keys()])
  const sortedPaths = [...allPaths].sort(cmpCodePoint)

  for (const p of sortedPaths) {
    const b = baseFiles.get(p)
    const h = headFiles.get(p)
    if (!b && h) {
      rawAdded.push({ path: p, newId: h.oid, mode: h.mode })
    } else if (b && !h) {
      rawDeleted.push({ path: p, oldId: b.oid, mode: b.mode })
    } else if (b && h && (b.oid !== h.oid || b.mode !== h.mode)) {
      modified.push({
        status: 'modified',
        category: classifyPath(p, rules),
        path: p,
        oldPath: null,
        oldId: b.oid,
        newId: h.oid,
      })
    }
  }

  // Deterministic rename pairing by exact blob OID
  const deletedByOid = new Map()
  for (const d of rawDeleted) {
    if (!deletedByOid.has(d.oldId)) deletedByOid.set(d.oldId, [])
    deletedByOid.get(d.oldId).push(d)
  }

  const changes = [...modified]
  const matchedDeletedPaths = new Set()

  for (const a of rawAdded) {
    const candidates = deletedByOid.get(a.newId)
    if (candidates && candidates.length > 0) {
      const d = candidates.shift()
      matchedDeletedPaths.add(d.path)
      changes.push({
        status: 'renamed',
        category: classifyPath(a.path, rules),
        path: a.path,
        oldPath: d.path,
        oldId: d.oldId,
        newId: a.newId,
      })
    } else {
      changes.push({
        status: 'added',
        category: classifyPath(a.path, rules),
        path: a.path,
        oldPath: null,
        oldId: null,
        newId: a.newId,
      })
    }
  }

  for (const d of rawDeleted) {
    if (matchedDeletedPaths.has(d.path)) continue
    changes.push({
      status: 'deleted',
      category: classifyPath(d.path, rules),
      path: d.path,
      oldPath: null,
      oldId: d.oldId,
      newId: null,
    })
  }

  changes.sort((a, b) => cmpCodePoint(a.path, b.path) || cmpCodePoint(a.status, b.status))

  const byCategory = Object.fromEntries(CATEGORY_IDS.map((id) => [id, 0]))
  let added = 0
  let modCount = 0
  let deleted = 0
  let renamed = 0
  for (const c of changes) {
    byCategory[c.category] = (byCategory[c.category] || 0) + 1
    if (c.status === 'added') added++
    else if (c.status === 'modified') modCount++
    else if (c.status === 'deleted') deleted++
    else if (c.status === 'renamed') renamed++
  }

  return {
    changes,
    summary: {
      totalChanged: changes.length,
      added,
      modified: modCount,
      deleted,
      renamed,
      byCategory,
    },
  }
}

export function parseTranscript(text) {
  if (typeof text !== 'string') {
    return { entries: new Map(), rawHeaderCount: 0, unparsedCount: 0 }
  }
  const entries = new Map()
  const blockRe = /^\$ exec --interpret ([\w-]+\.lyr)\n([\s\S]*?)^value (\(\)|\d+)\n\[0\]$/gm
  for (const [, name, stdout, result] of text.matchAll(blockRe)) {
    entries.set(name, {
      stdout,
      value: result === '()' ? null : Number(result),
    })
  }
  const rawHeaderCount = [...text.matchAll(/^\$ exec --interpret /gm)].length
  const unparsedCount = Math.max(0, rawHeaderCount - entries.size)
  return { entries, rawHeaderCount, unparsedCount }
}

export function checkLocalCorpus(corpusDir, rules) {
  const modifications = []
  const blobsPath = join(corpusDir, 'blobs.json')
  if (!existsSync(blobsPath)) {
    return {
      pinnedCount: 0,
      manifest: {},
      localModifications: [
        { path: 'blobs.json', kind: 'missing_manifest', expectedId: null, actualId: null },
      ],
    }
  }
  const manifest = JSON.parse(readFileSync(blobsPath, 'utf8'))
  const manifestKeys = Object.keys(manifest).sort(cmpCodePoint)

  for (const relPath of manifestKeys) {
    const expectedId = manifest[relPath]
    const fullPath = join(corpusDir, relPath)
    if (!existsSync(fullPath)) {
      modifications.push({ path: relPath, kind: 'missing_local', expectedId, actualId: null })
      continue
    }
    const actualId = gitBlobSha256(readFileSync(fullPath))
    if (actualId !== expectedId) {
      modifications.push({ path: relPath, kind: 'modified_local', expectedId, actualId })
    }
  }

  // Check for untracked direct corpus files
  for (const group of [rules.corpus.guide, rules.corpus.next]) {
    const localSubdir = join(corpusDir, group.localDir)
    if (!existsSync(localSubdir)) continue
    for (const entry of readdirSync(localSubdir, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      if (group.ignoreHidden && entry.name.startsWith('.')) continue
      const isTrackedKind =
        group.extensions.some((ext) => entry.name.endsWith(ext)) ||
        (group.transcriptFile && entry.name === group.transcriptFile)
      if (!isTrackedKind) continue
      const rel = `${group.localDir}/${entry.name}`
      if (!(rel in manifest)) {
        const actualId = gitBlobSha256(readFileSync(join(localSubdir, entry.name)))
        modifications.push({ path: rel, kind: 'untracked_local', expectedId: null, actualId })
      }
    }
  }

  modifications.sort((a, b) => cmpCodePoint(a.path, b.path))
  return {
    pinnedCount: manifestKeys.length,
    manifest,
    localModifications: modifications,
  }
}

function isDirectEligibleFile(path, dir, extensions, ignoreHidden, extraExact = null) {
  const prefix = dir + '/'
  if (!path.startsWith(prefix)) return null
  const rest = path.slice(prefix.length)
  if (rest.includes('/')) return null
  if (ignoreHidden && rest.startsWith('.')) return null
  if (extraExact && rest === extraExact) return rest
  if (extensions.some((ext) => rest.endsWith(ext))) return rest
  return null
}

async function analyzeCorpusImpact(baseFiles, headFiles, changes, rules, corpusDir, readBlob) {
  const localCheck = checkLocalCorpus(corpusDir, rules)
  const guideCfg = rules.corpus.guide
  const nextCfg = rules.corpus.next

  const localToUpstream = (localRel) => {
    if (localRel.startsWith(`${guideCfg.localDir}/`)) {
      return `${guideCfg.upstreamDir}/${localRel.slice(guideCfg.localDir.length + 1)}`
    }
    if (localRel.startsWith(`${nextCfg.localDir}/`)) {
      return `${nextCfg.upstreamDir}/${localRel.slice(nextCfg.localDir.length + 1)}`
    }
    return null
  }

  const pinnedUpstreamSet = new Set()
  const pinnedChanged = []
  for (const localRel of Object.keys(localCheck.manifest).sort(cmpCodePoint)) {
    const upPath = localToUpstream(localRel)
    if (!upPath) continue
    pinnedUpstreamSet.add(upPath)
    const b = baseFiles.get(upPath)
    const h = headFiles.get(upPath)
    if (!b && !h) continue
    if (!b || !h || b.oid !== h.oid) {
      pinnedChanged.push({
        localPath: localRel,
        upstreamPath: upPath,
        oldId: b?.oid || null,
        newId: h?.oid || null,
      })
    }
  }

  const inputChanged = []
  const expectedOnlyChanged = []
  const returnValueChanged = []
  const addedExamples = []
  const removedExamples = []
  const missingOracles = []
  const repairCasesChanged = []
  const rejectionCasesChanged = []

  const changedLyrSet = new Set()
  for (const c of changes) {
    if (c.path.endsWith('.lyr')) changedLyrSet.add(c.path)
    if (c.oldPath && c.oldPath.endsWith('.lyr')) changedLyrSet.add(c.oldPath)
  }

  // Track guide & next direct files and reject dir
  const rejectPrefix = `${nextCfg.rejectDir}/`
  for (const c of changes) {
    if (c.path.startsWith(rejectPrefix) || (c.oldPath && c.oldPath.startsWith(rejectPrefix))) {
      rejectionCasesChanged.push({
        status: c.status,
        path: c.path,
        oldPath: c.oldPath,
        oldId: c.oldId,
        newId: c.newId,
      })
    }

    const gName = isDirectEligibleFile(c.path, guideCfg.upstreamDir, guideCfg.extensions, guideCfg.ignoreHidden)
    const gOldName = c.oldPath
      ? isDirectEligibleFile(c.oldPath, guideCfg.upstreamDir, guideCfg.extensions, guideCfg.ignoreHidden)
      : null
    const nName = isDirectEligibleFile(
      c.path,
      nextCfg.upstreamDir,
      nextCfg.extensions,
      nextCfg.ignoreHidden,
      nextCfg.transcriptFile
    )
    const nOldName = c.oldPath
      ? isDirectEligibleFile(
          c.oldPath,
          nextCfg.upstreamDir,
          nextCfg.extensions,
          nextCfg.ignoreHidden,
          nextCfg.transcriptFile
        )
      : null

    if (gName && gName.startsWith(guideCfg.repairPrefix) && gName.endsWith('.lyr')) {
      repairCasesChanged.push({ status: c.status, path: c.path, oldPath: c.oldPath, oldId: c.oldId, newId: c.newId })
    } else if (gOldName && gOldName.startsWith(guideCfg.repairPrefix) && gOldName.endsWith('.lyr')) {
      repairCasesChanged.push({ status: c.status, path: c.path, oldPath: c.oldPath, oldId: c.oldId, newId: c.newId })
    }

    // Guide files
    if (gName) {
      if (gName.endsWith('.lyr')) {
        if (c.status === 'added' || (c.status === 'renamed' && !gOldName)) {
          addedExamples.push({ set: 'guide', path: c.path, newId: c.newId, pinned: pinnedUpstreamSet.has(c.path) })
        } else if (c.status === 'deleted') {
          removedExamples.push({ set: 'guide', path: c.path, oldId: c.oldId, pinned: pinnedUpstreamSet.has(c.path) })
        } else if (c.status === 'modified') {
          inputChanged.push({
            set: 'guide',
            path: c.path,
            isRepair: gName.startsWith(guideCfg.repairPrefix),
            oldId: c.oldId,
            newId: c.newId,
          })
        } else if (c.status === 'renamed' && gOldName) {
          removedExamples.push({ set: 'guide', path: c.oldPath, oldId: c.oldId, movedTo: c.path, pinned: pinnedUpstreamSet.has(c.oldPath) })
          addedExamples.push({ set: 'guide', path: c.path, newId: c.newId, movedFrom: c.oldPath, pinned: pinnedUpstreamSet.has(c.path) })
        }
      } else if (gName.endsWith('.out')) {
        const pairLyr = c.path.replace(/\.out$/, '.lyr')
        if (c.status === 'deleted') {
          missingOracles.push({ set: 'guide', path: c.path, reason: 'out_deleted', oldId: c.oldId })
        } else if (c.status === 'renamed' && gOldName) {
          missingOracles.push({ set: 'guide', path: c.oldPath, reason: 'out_moved', movedTo: c.path, oldId: c.oldId })
          expectedOnlyChanged.push({ set: 'guide', path: c.path, oracle: 'out_moved', oldId: c.oldId, newId: c.newId })
        } else if (c.status === 'modified' && !changedLyrSet.has(pairLyr)) {
          expectedOnlyChanged.push({ set: 'guide', path: c.path, oracle: 'out', oldId: c.oldId, newId: c.newId })
        } else if (c.status === 'added') {
          expectedOnlyChanged.push({ set: 'guide', path: c.path, oracle: 'out_added', oldId: null, newId: c.newId })
        }
      }
    } else if (gOldName && c.status === 'renamed') {
      // Moved OUT of guide/examples
      if (gOldName.endsWith('.lyr')) {
        removedExamples.push({ set: 'guide', path: c.oldPath, oldId: c.oldId, movedTo: c.path, pinned: pinnedUpstreamSet.has(c.oldPath) })
      } else if (gOldName.endsWith('.out')) {
        missingOracles.push({ set: 'guide', path: c.oldPath, reason: 'out_moved', movedTo: c.path, oldId: c.oldId })
      }
    }

    // Next files
    if (nName && nName.endsWith('.lyr')) {
      if (c.status === 'added' || (c.status === 'renamed' && !nOldName)) {
        addedExamples.push({ set: 'next', path: c.path, newId: c.newId, pinned: pinnedUpstreamSet.has(c.path) })
      } else if (c.status === 'deleted') {
        removedExamples.push({ set: 'next', path: c.path, oldId: c.oldId, pinned: pinnedUpstreamSet.has(c.path) })
      } else if (c.status === 'modified') {
        inputChanged.push({ set: 'next', path: c.path, isRepair: false, oldId: c.oldId, newId: c.newId })
      } else if (c.status === 'renamed' && nOldName) {
        removedExamples.push({ set: 'next', path: c.oldPath, oldId: c.oldId, movedTo: c.path, pinned: pinnedUpstreamSet.has(c.oldPath) })
        addedExamples.push({ set: 'next', path: c.path, newId: c.newId, movedFrom: c.oldPath, pinned: pinnedUpstreamSet.has(c.path) })
      }
    } else if (nOldName && nOldName.endsWith('.lyr') && c.status === 'renamed') {
      removedExamples.push({ set: 'next', path: c.oldPath, oldId: c.oldId, movedTo: c.path, pinned: pinnedUpstreamSet.has(c.oldPath) })
    }
  }

  // Also detect any direct eligible .lyr in head that is outside the 50 pinned files (even if present in base)
  const unpinnedUpstreamExamples = []
  for (const [p, entry] of headFiles.entries()) {
    const g = isDirectEligibleFile(p, guideCfg.upstreamDir, ['.lyr'], guideCfg.ignoreHidden)
    const n = isDirectEligibleFile(p, nextCfg.upstreamDir, ['.lyr'], nextCfg.ignoreHidden)
    if ((g || n) && !pinnedUpstreamSet.has(p)) {
      unpinnedUpstreamExamples.push({ set: g ? 'guide' : 'next', path: p, newId: entry.oid })
    }
  }
  unpinnedUpstreamExamples.sort((a, b) => cmpCodePoint(a.path, b.path))

  // Deep transcript analysis for lyren/compiler/examples/next/transcript.txt
  const transcriptPath = `${nextCfg.upstreamDir}/${nextCfg.transcriptFile}`
  const baseTr = baseFiles.get(transcriptPath)
  const headTr = headFiles.get(transcriptPath)
  const transcriptChanges = {
    changed: Boolean((baseTr?.oid || null) !== (headTr?.oid || null)),
    missingInHead: !headTr,
    formatOrCountChanged: false,
    baseCount: null,
    headCount: null,
    unparsedHeadBlocks: 0,
    addedEntries: [],
    removedEntries: [],
    stdoutChanged: [],
    valueChanged: [],
  }

  if (!headTr) {
    if (baseTr) {
      missingOracles.push({ set: 'next', path: transcriptPath, reason: 'transcript_deleted', oldId: baseTr.oid })
    }
  } else if (transcriptChanges.changed && readBlob) {
    const baseText = baseTr ? await readBlob(baseTr.oid) : null
    const headText = await readBlob(headTr.oid)
    if (headText !== null) {
      const parsedHead = parseTranscript(headText)
      const parsedBase = baseText !== null ? parseTranscript(baseText) : { entries: new Map(), rawHeaderCount: 0, unparsedCount: 0 }
      transcriptChanges.baseCount = parsedBase.entries.size
      transcriptChanges.headCount = parsedHead.entries.size
      transcriptChanges.unparsedHeadBlocks = parsedHead.unparsedCount
      if (
        parsedHead.entries.size !== nextCfg.expectedTranscriptCount ||
        parsedHead.entries.size !== parsedBase.entries.size ||
        parsedHead.unparsedCount > 0
      ) {
        transcriptChanges.formatOrCountChanged = true
      }

      const allNames = new Set([...parsedBase.entries.keys(), ...parsedHead.entries.keys()])
      for (const name of [...allNames].sort(cmpCodePoint)) {
        const bEntry = parsedBase.entries.get(name)
        const hEntry = parsedHead.entries.get(name)
        const fullLyrPath = `${nextCfg.upstreamDir}/${name}`
        if (!bEntry && hEntry) {
          transcriptChanges.addedEntries.push(name)
        } else if (bEntry && !hEntry) {
          transcriptChanges.removedEntries.push(name)
          missingOracles.push({ set: 'next', path: fullLyrPath, reason: 'transcript_entry_removed' })
        } else if (bEntry && hEntry) {
          if (bEntry.stdout !== hEntry.stdout) {
            transcriptChanges.stdoutChanged.push(name)
            if (!changedLyrSet.has(fullLyrPath)) {
              expectedOnlyChanged.push({ set: 'next', path: fullLyrPath, oracle: 'transcript_stdout' })
            }
          }
          if (bEntry.value !== hEntry.value) {
            transcriptChanges.valueChanged.push({ name, oldValue: bEntry.value, newValue: hEntry.value })
            returnValueChanged.push({
              set: 'next',
              path: fullLyrPath,
              oldValue: bEntry.value,
              newValue: hEntry.value,
            })
          }
        }
      }
    } else {
      transcriptChanges.formatOrCountChanged = true
    }
  }

  const hasCorpusImpact = Boolean(
    pinnedChanged.length > 0 ||
    inputChanged.length > 0 ||
    expectedOnlyChanged.length > 0 ||
    returnValueChanged.length > 0 ||
    addedExamples.length > 0 ||
    removedExamples.length > 0 ||
    missingOracles.length > 0 ||
    transcriptChanges.changed ||
    rejectionCasesChanged.length > 0 ||
    repairCasesChanged.length > 0 ||
    localCheck.localModifications.length > 0
  )

  return {
    pinnedCount: localCheck.pinnedCount,
    pinnedChangedCount: pinnedChanged.length,
    pinnedChanged,
    hasCorpusImpact,
    inputChanged,
    expectedOnlyChanged,
    returnValueChanged,
    addedExamples,
    removedExamples,
    unpinnedUpstreamExamples,
    missingOracles,
    transcriptChanges,
    rejectionCasesChanged,
    repairCasesChanged,
    localModifications: localCheck.localModifications,
  }
}

function detectWatchedWarnings(baseFiles, headFiles, rules, historyRelation, corpusImpact) {
  const warnings = []
  for (const dir of rules.watchedDirectories || []) {
    const prefix = dir + '/'
    let baseCount = 0
    let headCount = 0
    for (const p of baseFiles.keys()) if (p.startsWith(prefix)) baseCount++
    for (const p of headFiles.keys()) if (p.startsWith(prefix)) headCount++
    if (baseCount > 0 && headCount === 0) {
      warnings.push({
        code: 'WATCHED_DIR_DISAPPEARED',
        path: dir,
        message: `Watched directory "${dir}" had ${baseCount} files in base and 0 in head (moved or removed)`,
      })
    }
  }
  if (historyRelation === 'diverged' || historyRelation === 'behind' || historyRelation === 'unrelated') {
    warnings.push({
      code: 'NON_ANCESTOR_HISTORY',
      path: null,
      message: `Base and head have non-ancestor history relation: ${historyRelation}`,
    })
  }
  if (corpusImpact.transcriptChanges.formatOrCountChanged) {
    warnings.push({
      code: 'TRANSCRIPT_FORMAT_OR_COUNT_CHANGED',
      path: `${rules.corpus.next.upstreamDir}/${rules.corpus.next.transcriptFile}`,
      message: `Transcript count/format changed (base=${corpusImpact.transcriptChanges.baseCount}, head=${corpusImpact.transcriptChanges.headCount}, unparsed=${corpusImpact.transcriptChanges.unparsedHeadBlocks})`,
    })
  }
  if (corpusImpact.localModifications.length > 0) {
    warnings.push({
      code: 'LOCAL_CORPUS_MODIFIED',
      path: 'corpus',
      message: `Detected ${corpusImpact.localModifications.length} local corpus integrity deviation(s)`,
    })
  }
  return warnings
}

export async function runUpstreamCheck(argv) {
  const fetchedAt = new Date().toISOString()
  let opts
  let rules
  try {
    opts = parseArgs(argv)
    if (opts.help) {
      console.log(
        'Usage: node scripts/upstream-check.mjs [--base <sha256>] [--ref <ref>] [--json <path>] [--fail-on-change] [--offline --repo <path>]'
      )
      return { exitCode: 0, report: null }
    }
    rules = JSON.parse(readFileSync(opts.rulesPath, 'utf8'))
    const baseInput = opts.base ?? readFileSync(join(opts.corpusDir, 'REVISION'), 'utf8').trim()
    const baseSha = validateSha256(baseInput, '--base / corpus/REVISION')
    const headRef = validateRef(opts.ref ?? rules.defaultRef, '--ref')

    let inspected
    if (opts.offline) {
      inspected = inspectLocalGitRepo(opts.repo, baseSha, headRef)
    } else if (opts.apiBase || opts.transport === 'api') {
      const apiBase = opts.apiBase || 'https://api.github.com'
      inspected = await inspectViaGitHubApi(apiBase, rules.repository, baseSha, headRef, opts)
    } else {
      try {
        inspected = await inspectRemoteGitBare(rules.repository, baseSha, headRef, opts)
      } catch (gitErr) {
        if (opts.transport === 'git') throw gitErr
        inspected = await inspectViaGitHubApi('https://api.github.com', rules.repository, baseSha, headRef, opts)
      }
    }

    try {
      const { changes, summary } = diffTrees(inspected.baseFiles, inspected.headFiles, rules)
      const readBlob = inspected.readBlobAsync
        ? inspected.readBlobAsync
        : inspected.readBlob
          ? async (oid) => inspected.readBlob(oid)
          : null
      const corpusImpact = await analyzeCorpusImpact(
        inspected.baseFiles,
        inspected.headFiles,
        changes,
        rules,
        opts.corpusDir,
        readBlob
      )
      const warnings = detectWatchedWarnings(
        inspected.baseFiles,
        inspected.headFiles,
        rules,
        inspected.historyRelation,
        corpusImpact
      )

      const hasChanges = changes.length > 0 || inspected.baseSha !== inspected.headSha
      const repoUrl = `https://github.com/${rules.repository}`
      const report = {
        schemaVersion: 1,
        repository: rules.repository,
        hashFormat: rules.hashFormat,
        base: {
          ref: opts.base ? opts.base : 'corpus/REVISION',
          sha: inspected.baseSha,
          treeSha: inspected.baseTreeSha,
        },
        head: {
          ref: headRef,
          sha: inspected.headSha,
          treeSha: inspected.headTreeSha,
        },
        fetchedAt,
        transport: inspected.transport,
        completeness: inspected.completeness,
        historyRelation: inspected.historyRelation,
        hasChanges,
        summary,
        changes,
        corpusImpact,
        warnings,
        links: {
          repo: repoUrl,
          baseCommit: `${repoUrl}/commit/${inspected.baseSha}`,
          headCommit: `${repoUrl}/commit/${inspected.headSha}`,
          compare: `${repoUrl}/compare/${inspected.baseSha}...${inspected.headSha}`,
        },
        error: null,
      }

      if (opts.jsonPath) writeJsonAtomic(opts.jsonPath, report)

      const isComplete = report.completeness.status === 'complete'
      const exitCode = !isComplete ? 2 : opts.failOnChange && hasChanges ? 1 : 0
      return { exitCode, report }
    } finally {
      inspected.cleanup()
    }
  } catch (err) {
    const code = err instanceof UpstreamCheckError ? err.code : 'UNEXPECTED_ERROR'
    const repoSlug = rules?.repository || 'lyren-lang/lyren'
    const errorReport = {
      schemaVersion: 1,
      repository: repoSlug,
      hashFormat: 'sha256',
      base: { ref: opts?.base || 'corpus/REVISION', sha: null, treeSha: null },
      head: { ref: opts?.ref || rules?.defaultRef || 'main', sha: null, treeSha: null },
      fetchedAt,
      transport: opts?.offline ? 'git-offline' : opts?.apiBase ? 'github-api' : 'git-bare',
      completeness: {
        status: 'incomplete',
        reason: err.message,
        truncated: false,
        totalFilesBase: 0,
        totalFilesHead: 0,
      },
      historyRelation: 'unknown',
      hasChanges: false,
      summary: {
        totalChanged: 0,
        added: 0,
        modified: 0,
        deleted: 0,
        renamed: 0,
        byCategory: Object.fromEntries(CATEGORY_IDS.map((id) => [id, 0])),
      },
      changes: [],
      corpusImpact: {
        pinnedCount: 0,
        pinnedChangedCount: 0,
        pinnedChanged: [],
        hasCorpusImpact: false,
        inputChanged: [],
        expectedOnlyChanged: [],
        returnValueChanged: [],
        addedExamples: [],
        removedExamples: [],
        unpinnedUpstreamExamples: [],
        missingOracles: [],
        transcriptChanges: {
          changed: false,
          missingInHead: false,
          formatOrCountChanged: false,
          baseCount: null,
          headCount: null,
          unparsedHeadBlocks: 0,
          addedEntries: [],
          removedEntries: [],
          stdoutChanged: [],
          valueChanged: [],
        },
        rejectionCasesChanged: [],
        repairCasesChanged: [],
        localModifications: [],
      },
      warnings: [],
      links: {
        repo: `https://github.com/${repoSlug}`,
        baseCommit: null,
        headCommit: null,
        compare: null,
      },
      error: { code, message: err.message },
    }
    if (opts?.jsonPath && code !== 'UNSAFE_OUTPUT_PATH') {
      try {
        writeJsonAtomic(opts.jsonPath, errorReport)
      } catch {}
    }
    return { exitCode: 2, report: errorReport }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { exitCode, report } = await runUpstreamCheck(process.argv.slice(2))
  if (report) {
    if (report.error) {
      console.error(`UPSTREAM_CHECK_ERROR [${report.error.code}]: ${report.error.message}`)
    } else {
      console.log(
        `upstream: ${report.base.sha.slice(0, 12)}..${report.head.sha.slice(0, 12)} ` +
        `relation=${report.historyRelation} complete=${report.completeness.status} ` +
        `changed=${report.summary.totalChanged} pinnedChanged=${report.corpusImpact.pinnedChangedCount} ` +
        `warnings=${report.warnings.length}`
      )
    }
  }
  process.exit(exitCode)
}
