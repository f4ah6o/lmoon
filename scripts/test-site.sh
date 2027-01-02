#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp dist/{index.html,dashboard.js} "$tmp"

cat >> "$tmp/dashboard.js" <<'JS'
function check(ok, msg) { if (!ok) throw Error('dashboard assertion failed: ' + msg) }
check(document.documentElement.scrollWidth <= window.innerWidth, 'overflow')
check($('results-real').rows.length === 1, 'real bench row')
check($('results-synth').rows.length === 4, 'synth bench rows')
if (r.execBench && Array.isArray(r.execBench.workloads) && r.execBench.workloads.length > 0) {
  check($('exec-bench-list').rows.length >= r.execBench.workloads.length * 5, 'exec bench rows')
  check($('exec-bench-list').rows[0].cells.length === 9, 'exec bench 9 columns')
  check($('exec-bench-kpis').children.length === 4, 'exec bench 4 KPI cards')
  check($('exec-bench-dotplot').querySelector('svg') !== null, 'exec bench SVG dotplot rendered')
  check($('exec-bench-dotplot').querySelectorAll('circle').length >= r.execBench.workloads.length, 'exec bench dotplot circles')
  check($('exec-bench-bars').children.length === r.execBench.workloads.length, 'exec bench workload bar cards')
}
// Verify graceful fallback when execBench is absent
renderExecBench(null)
check($('exec-bench-meta').textContent === '未計測', 'exec bench null fallback')
check($('exec-bench-plot-wrap').style.display === 'none', 'exec bench plot hidden when null')
renderExecBench(r.execBench)
check($('list').rows.length === r.cases.length, 'all cases')
document.querySelector('[data-filter="unsupported"]').click()
check($('list').rows.length === r.cases.filter(c=>c.status==='unsupported').length, 'unsupported filter')
document.querySelector('[data-filter="all"]').click()
$('search').value = 'frames.lyr'
$('search').dispatchEvent(new Event('input'))
check($('list').rows.length === 1, 'search frames.lyr')

// Verify 1-entry history (no fabricated baseline)
const singleEntry = h.entries[0]
renderHistory({ schemaVersion: 1, maxEntries: 30, entries: [singleEntry] })
check($('history-list').rows.length === 1, 'history 1 row')
check($('history-list').rows[0].cells[7].textContent === '-', 'no fake baseline delta')

// Verify multi-entry history with condition mismatch (no naive %)
const secondDiffCond = { ...singleEntry, sha: 'b'.repeat(40), conditionKey: 'different-cond' }
renderHistory({ schemaVersion: 1, maxEntries: 30, entries: [singleEntry, secondDiffCond] })
check($('history-list').rows.length === 2, 'history 2 rows')
check($('history-list').rows[0].cells[7].textContent === '条件差あり', 'condition mismatch guard')

// Verify upstream states: 0 changes, changes present (+ XSS escape), and error
const baseUp = {
  schemaVersion: 1,
  fetchedAt: '2027-01-02T00:00:00.000Z',
  completeness: { status: 'complete', reason: null },
  historyRelation: 'identical',
  hasChanges: false,
  base: { sha: '8'.repeat(64) },
  head: { sha: '8'.repeat(64) },
  summary: { totalChanged: 0, byCategory: { spec: 0, syntax_types_semantics_runtime: 0, std: 0, examples_oracles: 0, tests: 0, other: 0 } },
  corpusImpact: { pinnedCount: 50, pinnedChangedCount: 0, inputChanged: [], expectedOnlyChanged: [], returnValueChanged: [], addedExamples: [], removedExamples: [], missingOracles: [], localModifications: [] },
  warnings: [],
  links: { baseCommit: 'https://github.com/lyren-lang/lyren/commit/' + '8'.repeat(64), headCommit: 'https://github.com/lyren-lang/lyren/commit/' + '8'.repeat(64), compare: 'https://github.com/lyren-lang/lyren/compare/' + '8'.repeat(64) + '...' + '8'.repeat(64) },
  error: null,
}
renderUpstream(baseUp)
check($('upstream-badge').textContent === '差分なし', 'upstream 0 changes')

const xssUp = {
  ...baseUp,
  hasChanges: true,
  historyRelation: 'ancestor',
  summary: { totalChanged: 3, byCategory: { spec: 1, syntax_types_semantics_runtime: 2, std: 0, examples_oracles: 0, tests: 0, other: 0 } },
  warnings: [{ code: 'XSS_TEST', message: '<img src=x onerror=alert(1)>' }],
  links: { baseCommit: 'javascript:alert(1)', headCommit: baseUp.links.headCommit, compare: baseUp.links.compare },
}
renderUpstream(xssUp)
check($('upstream-badge').textContent.includes('変更あり'), 'upstream changes present')
check($('upstream-warnings').querySelector('img') === null, 'XSS escaped in warnings')
check($('upstream-meta').querySelector('a[href^="javascript:"]') === null, 'unsafe href rejected')

renderUpstream({ ...baseUp, completeness: { status: 'incomplete', reason: 'timeout' }, error: { code: 'NETWORK_ERROR', message: 'timeout' } })
check($('upstream-badge').textContent === '取得失敗', 'upstream fetch error')

check(document.documentElement.scrollWidth <= window.innerWidth, 'overflow after dynamic renders')
document.title = 'Dashboard passed'
JS

for width in 390 1280; do
  google-chrome --headless --no-sandbox --disable-gpu --window-size="$width,960" --dump-dom "file://$tmp/index.html" > "$tmp/page"
  grep -q '<title>Dashboard passed</title>' "$tmp/page"
  echo "Dashboard PASS at $width"
done
