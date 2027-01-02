const $ = id => document.getElementById(id)
const r = JSON.parse($('report').textContent)
const h = $('history-data') ? JSON.parse($('history-data').textContent) : null
const u = $('upstream-data') ? JSON.parse($('upstream-data').textContent) : null
const repo = 'https://github.com/f4ah6o/lmoon'
const num = n => Number(n).toLocaleString('en-US')
const pct = (a,b) => (100*a/b).toFixed(1)+'%'
const fmtJst = iso => new Date(iso).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})
const matched = r.cases.filter(c=>c.status==='matched')
const upstream = matched.filter(c=>c.oracle!=='local').length
const total = r.coverage.find(x=>x.name==='Total')
const big = r.benchmarks.find(b=>b.id==='synthetic-100000' || (b.name==='Synthetic' && b.lines===100000)) || r.benchmarks.at(-1)

function safeHref(url) {
  if (typeof url !== 'string') return null
  if (url.startsWith('https://github.com/') || url.startsWith('https://mooncakes.io/')) return url
  return null
}
function link(url, text) {
  const safe = safeHref(url)
  if (!safe) {
    const span = document.createElement('span')
    span.textContent = text
    return span
  }
  const a = document.createElement('a')
  a.href = safe
  a.textContent = text
  return a
}
function meter(el, v, max, label) {
  el.max = max
  el.value = v
  el.setAttribute('aria-label',label)
}

$('meta').append(fmtJst(r.date)+' JST · ', link(repo+'/commit/'+r.sha,r.sha.slice(0,8)))
if (r.run) $('meta').append(' · ',link(repo+'/actions/runs/'+r.run,'CI ログ ↗'))
$('up').href = 'https://github.com/lyren-lang/lyren/tree/'+r.upstream
$('time').textContent = big.median.toFixed(1)+' ms'
$('rate').textContent = '中央値 · '+num(big.rate)+' 行 / 秒'
$('pass').textContent = matched.length+' / '+r.cases.length
$('oracles').textContent = pct(matched.length,r.cases.length)+' · 上流 '+upstream+' 件、自前 '+(matched.length-upstream)+' 件'
meter($('matchbar'),matched.length,r.cases.length,'出力一致')
$('cov').textContent = pct(total.hit,total.count)
meter($('covbar'),total.hit,total.count,'テストカバレッジ')
$('count').textContent = total.hit+' / '+total.count+' 箇所を実行'
$('machine').textContent = [r.cpu,r.os,r.moon,'Node.js '+r.node,r.conditionKey?'条件 ID '+r.conditionKey:null].filter(Boolean).join(' · ')

// Benchmarks: separate real corpus batch vs synthetic rows
const realRows = r.benchmarks.filter(b => b.kind === 'real' || b.name === 'Verified corpus')
const synthRows = r.benchmarks.filter(b => b.kind === 'synthetic' || b.name === 'Synthetic')
const maxRate = Math.max(...r.benchmarks.map(x=>x.rate))
function appendBenchRow(tbody, b, label) {
  const tr = tbody.insertRow()
  for (const v of [label, num(b.lines), b.median.toFixed(3), b.p90.toFixed(3), num(b.rate)]) {
    tr.insertCell().textContent = v
  }
  const idCell = tr.insertCell()
  idCell.className = 'mono'
  idCell.textContent = b.inputId || '-'
  const cell = tr.insertCell()
  cell.className = 'bar'
  const bar = document.createElement('progress')
  meter(bar, b.rate, maxRate, '相対速度')
  cell.append(bar)
}
for (const b of realRows) appendBenchRow($('results-real'), b, '実例 '+b.files+' 件')
for (const b of synthRows) appendBenchRow($('results-synth'), b, '合成 '+num(b.lines)+' 行')

// 3-track execution speed benchmark section
function renderExecBench(eb) {
  const tbody = $('exec-bench-list')
  const meta = $('exec-bench-meta')
  const note = $('exec-bench-note')
  const controls = $('exec-bench-controls')
  const refs = $('exec-bench-refs')
  if (!tbody) return
  tbody.replaceChildren()
  controls.replaceChildren()
  refs.replaceChildren()
  if (!eb || !Array.isArray(eb.workloads) || eb.workloads.length === 0) {
    meta.textContent = '未計測'
    note.textContent = '実行速度ベンチマーク結果はこのレポートに含まれていません。'
    return
  }
  const m = eb.methodology || {}
  meta.textContent = 'warmup '+(m.warmupRuns ?? '-')+' / '+(m.sampleCount ?? '-')+' samples · '+(m.scheduling || 'interleaved')
  note.textContent = 'lyren 直接実行・lmoon 変換後 MoonBit（native / js）・mooncakes/標準ライブラリ実装（native / js）を同一ワークロード・同一期待出力一致アサーションで比較します。ビルド時間と実行時間を分離し、未実行/制約時は NOT_RUN / BLOCKED を明示します。'
  const trackLabels = [
    ['lyren-native', 'lyren 直接'],
    ['lmoon-native', 'lmoon 変換'],
    ['lmoon-js', 'lmoon 変換'],
    ['mooncakes-native', 'mooncakes / core'],
    ['mooncakes-js', 'mooncakes / core'],
  ]
  const fmtMs = v => (typeof v === 'number' ? v.toFixed(2) : '-')
  for (const w of eb.workloads) {
    for (const [key, label] of trackLabels) {
      const t = w.tracks?.[key]
      if (!t) continue
      const tr = tbody.insertRow()
      tr.insertCell().textContent = w.id
      tr.insertCell().textContent = label + ' (' + key + ')'
      tr.insertCell().textContent = t.target || '-'
      const stCell = tr.insertCell()
      stCell.textContent = String(t.status || 'not_run').toUpperCase()
      stCell.className = t.status === 'pass' ? 'good' : (t.status === 'failed' ? 'bad' : 'warn')
      tr.insertCell().textContent = fmtMs(t.buildMs)
      tr.insertCell().textContent = fmtMs(t.execMedianMs)
      tr.insertCell().textContent = fmtMs(t.execP90Ms)
      const noteCell = tr.insertCell()
      if (t.status !== 'pass') {
        noteCell.textContent = t.reason || '-'
        noteCell.className = 'muted'
      } else if (key === 'lmoon-native' && w.ratios?.lmoonNativeOverMooncakesNative != null) {
        const parts = ['vs mooncakes(native): ' + w.ratios.lmoonNativeOverMooncakesNative.toFixed(2) + 'x']
        if (w.ratios.lmoonNativeOverLyrenNative != null) {
          parts.push('vs lyren: ' + w.ratios.lmoonNativeOverLyrenNative.toFixed(2) + 'x')
        }
        noteCell.textContent = parts.join(' / ')
      } else if (key === 'lmoon-js' && w.ratios?.lmoonJsOverMooncakesJs != null) {
        noteCell.textContent = 'vs mooncakes(js): ' + w.ratios.lmoonJsOverMooncakesJs.toFixed(2) + 'x'
      } else {
        noteCell.textContent = t.outputMatched ? '出力一致' : '不一致'
      }
    }
  }
  const sp = eb.negativeControls?.spawnOverhead || {}
  const spParts = Object.entries(sp)
    .filter(([, v]) => v && v.status === 'pass' && typeof v.execMedianMs === 'number')
    .map(([k, v]) => k + ' ' + v.execMedianMs.toFixed(2) + 'ms')
  const pCtrl = document.createElement('p')
  pCtrl.textContent = 'Negative control（プロセス起動オーバーヘッド中央値）: ' + (spParts.length ? spParts.join(' · ') : '計測なし') +
    ' ／ 未変換エラー検証: ' + String(eb.negativeControls?.untranslatableInput?.status || '-').toUpperCase()
  controls.append(pCtrl)

  const pRef = document.createElement('p')
  pRef.append('Mooncakes / 対照実装: ')
  eb.workloads.forEach((w, idx) => {
    const ref = w.mooncakesRef
    if (!ref) return
    if (idx > 0) pRef.append(' · ')
    pRef.append(w.id + ' → ', link(ref.url, ref.package + ' (' + ref.module + '@' + ref.version + ', ' + ref.license + ')'))
  })
  refs.append(pRef)
}
renderExecBench(r.execBench)

// History section (no fabricated baseline; guard cross-condition comparison)
function renderHistory(historyObj) {
  const entries = Array.isArray(historyObj?.entries) ? historyObj.entries : []
  $('history-count').textContent = '直近 '+entries.length+' 件 / 最大 '+(historyObj?.maxEntries || 30)+' 件'
  $('history-list').replaceChildren()
  if (entries.length === 0) {
    $('history-note').textContent = '計測履歴はまだありません。'
    return
  }
  if (entries.length === 1) {
    $('history-note').textContent = '履歴 1 件のみ表示しています（架空ベースラインは作成しません。同条件の次回計測から前回比を表示します）。'
  } else {
    $('history-note').textContent = '同一計測条件（CPU・OS・Moon・Node・上流固定 SHA・入力 ID 一致）の連続計測のみ 10 万行処理速度の前回比を表示します。条件が異なる場合は単純な改善率を表示しません。'
  }
  // Display newest first
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    const prev = i > 0 ? entries[i - 1] : null
    const tr = $('history-list').insertRow()
    tr.insertCell().textContent = fmtJst(e.date)
    const shaCell = tr.insertCell()
    shaCell.className = 'mono'
    shaCell.append(link(repo+'/commit/'+e.sha, String(e.sha).slice(0,8)))
    tr.insertCell().textContent = pct(e.coverage.hit, e.coverage.count)
    tr.insertCell().textContent = e.examples.matched+' / '+e.examples.total
    tr.insertCell().textContent = e.benchmarks.corpus.median.toFixed(3)
    tr.insertCell().textContent = e.benchmarks.synthetic100k.median.toFixed(1)
    tr.insertCell().textContent = num(e.benchmarks.synthetic100k.rate)
    const diffCell = tr.insertCell()
    if (!prev) {
      diffCell.textContent = '-'
      diffCell.className = 'muted'
    } else if (
      prev.conditionKey !== e.conditionKey ||
      prev.benchmarks?.synthetic100k?.lines !== e.benchmarks?.synthetic100k?.lines ||
      (prev.benchmarks?.synthetic100k?.inputId && e.benchmarks?.synthetic100k?.inputId &&
        prev.benchmarks.synthetic100k.inputId !== e.benchmarks.synthetic100k.inputId)
    ) {
      diffCell.textContent = '条件差あり'
      diffCell.className = 'warn'
    } else {
      const deltaPct = ((e.benchmarks.synthetic100k.rate - prev.benchmarks.synthetic100k.rate) / prev.benchmarks.synthetic100k.rate) * 100
      diffCell.textContent = (deltaPct >= 0 ? '+' : '') + deltaPct.toFixed(1) + '%'
      diffCell.className = deltaPct >= 0 ? 'good' : 'bad'
    }
  }
}
renderHistory(h)

// Upstream status section (strictly textContent + safeHref)
function renderUpstream(up) {
  const badge = $('upstream-badge')
  const summary = $('upstream-summary')
  const meta = $('upstream-meta')
  const cats = $('upstream-categories')
  const impact = $('upstream-impact')
  const warns = $('upstream-warnings')
  meta.replaceChildren()
  cats.replaceChildren()
  impact.replaceChildren()
  warns.replaceChildren()

  if (!up) {
    badge.textContent = '未取得'
    badge.className = 'badge'
    summary.textContent = '上流変更チェック結果はまだ公開されていません（npm run upstream:check または日次ワークフローで生成されます）。'
    if ($('upstream-json-link')) $('upstream-json-link').style.display = 'none'
    return
  }

  const addKv = (label, valueNodeOrText) => {
    const box = document.createElement('div')
    const sm = document.createElement('small')
    sm.textContent = label
    const st = document.createElement('strong')
    if (typeof valueNodeOrText === 'string') st.textContent = valueNodeOrText
    else st.append(valueNodeOrText)
    box.append(sm, st)
    meta.append(box)
  }

  if (up.error || up.completeness?.status !== 'complete') {
    badge.textContent = up.error ? '取得失敗' : '不完全 (incomplete)'
    badge.className = 'badge err'
    summary.textContent = up.error
      ? '上流チェックに失敗しました [' + up.error.code + ']: ' + up.error.message
      : 'ツリー取得が不完全です: ' + (up.completeness?.reason || 'unknown')
    addKv('取得時刻 (JST)', up.fetchedAt ? fmtJst(up.fetchedAt) : '-')
    addKv('完全性', up.completeness?.status || 'incomplete')
    return
  }

  if (!up.hasChanges) {
    badge.textContent = '差分なし'
    badge.className = 'badge ok'
    summary.textContent = '固定版と上流参照先に差分はありません。'
  } else {
    badge.textContent = '変更あり (' + num(up.summary.totalChanged) + ' 件)'
    badge.className = 'badge changed'
    summary.textContent =
      '上流に ' + num(up.summary.totalChanged) + ' 件の変更があります（固定コーパス影響: ' +
      up.corpusImpact.pinnedChangedCount + ' / ' + up.corpusImpact.pinnedCount + ' 件）。'
  }

  addKv('取得時刻 (JST)', fmtJst(up.fetchedAt))
  addKv('履歴関係', String(up.historyRelation || 'unknown'))
  addKv('固定 Base (SHA-256)', up.links?.baseCommit ? link(up.links.baseCommit, String(up.base.sha).slice(0,12)) : String(up.base?.sha || '-').slice(0,12))
  addKv('上流 Head (SHA-256)', up.links?.headCommit ? link(up.links.headCommit, String(up.head.sha).slice(0,12)) : String(up.head?.sha || '-').slice(0,12))
  if (up.links?.compare) addKv('GitHub 比較', link(up.links.compare, 'Compare ↗'))

  const catLabels = {
    spec: '仕様/文書',
    syntax_types_semantics_runtime: '構文/型/意味論/実行',
    std: '標準ライブラリ',
    examples_oracles: '実例/照合元',
    tests: 'テスト',
    other: 'その他',
  }
  for (const [k, label] of Object.entries(catLabels)) {
    const b = document.createElement('span')
    b.className = 'badge'
    b.textContent = label + ': ' + num(up.summary?.byCategory?.[k] || 0)
    cats.append(b)
  }

  const ci = up.corpusImpact
  const p = document.createElement('p')
  p.textContent =
    '固定コーパス影響 — 固定50件差分: ' + ci.pinnedChangedCount +
    ' · 入力変更: ' + ci.inputChanged.length +
    ' · 期待値のみ: ' + ci.expectedOnlyChanged.length +
    ' · 戻り値変更: ' + ci.returnValueChanged.length +
    ' · 新規例: ' + ci.addedExamples.length +
    ' · 削除例: ' + ci.removedExamples.length +
    ' · 照合元欠落: ' + ci.missingOracles.length +
    ' · ローカル改変: ' + ci.localModifications.length
  impact.append(p)

  if (Array.isArray(up.warnings) && up.warnings.length > 0) {
    const ul = document.createElement('ul')
    for (const w of up.warnings) {
      const li = document.createElement('li')
      li.className = 'warn'
      li.textContent = '[' + w.code + '] ' + w.message
      ul.append(li)
    }
    warns.append(ul)
  }
}
renderUpstream(u)

for (const m of r.coverage.filter(c=>c.name!=='Total')) {
  const group = document.createElement('div')
  const row = document.createElement('div')
  row.className = 'row'
  row.append(link(repo+'/blob/'+r.sha+'/'+m.name,m.name),m.hit+' / '+m.count+' · '+pct(m.hit,m.count))
  const bar = document.createElement('progress')
  meter(bar,m.hit,m.count,m.name)
  group.append(row,bar)
  $('modules').append(group)
}
const translated = r.cases.filter(c=>c.status!=='unsupported').length
const compiled = r.cases.filter(c=>['compiled','matched'].includes(c.status)).length
$('stages').textContent = '全 '+r.cases.length+' 件　→　変換 '+translated+' 件　→　ビルド成功 '+compiled+' 件　→　出力一致 '+matched.length+' 件'
let filter = 'all'
function render() {
  $('list').replaceChildren()
  for (const c of r.cases) {
    if (filter!=='all' && filter!==c.status || !c.file.includes($('search').value.toLowerCase())) continue
    const row = $('list').insertRow()
    row.insertCell().append(link(repo+'/blob/'+r.sha+'/corpus/'+c.file,c.file))
    const status = row.insertCell()
    status.textContent = {matched:'一致',unsupported:'未対応',compiled:'ビルド済み',translated:'変換済み'}[c.status]
    status.className = c.status==='matched'?'good':'bad'
    row.insertCell().textContent = c.reason || ({upstream:'上流の .out',transcript:'上流の実行記録',local:'プロジェクトの期待値'}[c.oracle] || '未照合') + (c.value===undefined?'':' · 戻り値 '+c.value)
  }
  $('shown').textContent = $('list').rows.length+' 件を表示'
}
for (const b of document.querySelectorAll('button')) b.onclick = () => {
  filter = b.dataset.filter
  for (const el of document.querySelectorAll('button')) el.setAttribute('aria-pressed',el===b)
  render()
}
$('search').oninput = render
render()
