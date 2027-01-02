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

// 3-track execution speed benchmark section (bmoon-style visual speed comparison)
function renderExecBench(eb) {
  const tbody = $('exec-bench-list')
  const meta = $('exec-bench-meta')
  const note = $('exec-bench-note')
  const kpis = $('exec-bench-kpis')
  const plotWrap = $('exec-bench-plot-wrap')
  const legend = $('exec-bench-legend')
  const dotplot = $('exec-bench-dotplot')
  const bars = $('exec-bench-bars')
  const controls = $('exec-bench-controls')
  const refs = $('exec-bench-refs')
  if (!tbody) return
  tbody.replaceChildren()
  if (kpis) kpis.replaceChildren()
  if (legend) legend.replaceChildren()
  if (dotplot) dotplot.replaceChildren()
  if (bars) bars.replaceChildren()
  controls.replaceChildren()
  refs.replaceChildren()
  if (!eb || !Array.isArray(eb.workloads) || eb.workloads.length === 0) {
    meta.textContent = '未計測'
    note.textContent = '実行速度ベンチマーク結果はこのレポートに含まれていません。'
    if (plotWrap) plotWrap.style.display = 'none'
    return
  }
  if (plotWrap) plotWrap.style.display = ''
  const m = eb.methodology || {}
  meta.textContent = 'warmup '+(m.warmupRuns ?? '-')+' / '+(m.sampleCount ?? '-')+' samples · '+(m.scheduling || 'interleaved')
  note.textContent = 'lyren 直接実行・lmoon 変換後 MoonBit（native / js）・mooncakes/標準ライブラリ実装（native / js）を同一ワークロード・同一期待出力一致アサーションで比較します。ビルド時間と実行時間を分離し、未実行/制約時は NOT_RUN / BLOCKED を明示します。'

  const trackMeta = [
    ['lyren-native', 'lyren 直接', '#d96b1f'],
    ['lmoon-native', 'lmoon (native)', '#2563eb'],
    ['mooncakes-native', 'mooncakes / core (native)', '#087867'],
    ['lmoon-js', 'lmoon (js)', '#6366f1'],
    ['mooncakes-js', 'mooncakes / core (js)', '#0e7490'],
  ]
  const fmtMs = v => (typeof v === 'number' ? v.toFixed(2) : '-')
  const speedPct = timeRatio => (typeof timeRatio === 'number' && timeRatio > 0 ? (100 / timeRatio) : null)
  const geomean = xs => {
    const valid = xs.filter(x => typeof x === 'number' && Number.isFinite(x) && x > 0)
    if (valid.length === 0) return null
    return Math.exp(valid.reduce((acc, x) => acc + Math.log(x), 0) / valid.length)
  }

  // 1. KPI Summary Strip
  if (kpis) {
    const seriesSpecs = [
      {
        label: 'lmoon vs lyren (native)',
        ratios: eb.workloads.map(w => ({ id: w.id, r: w.ratios?.lmoonNativeOverLyrenNative })),
        mode: 'speed',
      },
      {
        label: 'lmoon vs mooncakes/core (native)',
        ratios: eb.workloads.map(w => ({ id: w.id, r: w.ratios?.lmoonNativeOverMooncakesNative })),
        mode: 'speed',
      },
      {
        label: 'lmoon vs mooncakes/core (js)',
        ratios: eb.workloads.map(w => ({ id: w.id, r: w.ratios?.lmoonJsOverMooncakesJs })),
        mode: 'speed',
      },
      {
        label: 'lmoon js ÷ native',
        ratios: eb.workloads.map(w => ({ id: w.id, r: w.ratios?.lmoonJsOverLmoonNative })),
        mode: 'time',
      },
    ]
    for (const s of seriesSpecs) {
      const box = document.createElement('div')
      const sm = document.createElement('small')
      sm.textContent = s.label
      const val = document.createElement('div')
      val.className = 'kpi-val'
      const sub = document.createElement('span')
      sub.className = 'kpi-sub'
      const gmTime = geomean(s.ratios.map(x => x.r))
      if (gmTime == null) {
        val.textContent = '—'
        val.classList.add('muted')
        sub.textContent = '計測対象なし'
      } else if (s.mode === 'speed') {
        const gmPct = 100 / gmTime
        val.textContent = gmPct.toFixed(1) + '%'
        if (gmPct >= 100) val.classList.add('good')
        else if (gmPct < 75) val.classList.add('warn')
        const parts = s.ratios
          .filter(x => typeof x.r === 'number' && x.r > 0)
          .map(x => x.id + ' ' + (100 / x.r).toFixed(1) + '%')
        sub.textContent = '幾何平均 (' + gmTime.toFixed(2) + '×) · ' + parts.join(' / ')
      } else {
        val.textContent = gmTime.toFixed(2) + '×'
        const parts = s.ratios
          .filter(x => typeof x.r === 'number' && x.r > 0)
          .map(x => x.id + ' ' + x.r.toFixed(2) + '×')
        sub.textContent = '幾何平均 · ' + parts.join(' / ')
      }
      box.append(sm, val, sub)
      kpis.append(box)
    }
  }

  // 2. Zero-CDN SVG Speed Ratio Dot Plot (100% parity dashed reference line)
  const plotSeries = [
    { key: 'lmoonNativeOverLyrenNative', label: 'lmoon vs lyren (native)', color: '#d96b1f', dy: -13 },
    { key: 'lmoonNativeOverMooncakesNative', label: 'lmoon vs mooncakes/core (native)', color: '#2563eb', dy: 0 },
    { key: 'lmoonJsOverMooncakesJs', label: 'lmoon vs mooncakes/core (js)', color: '#087867', dy: 13 },
  ]
  if (legend) {
    for (const ps of plotSeries) {
      const item = document.createElement('span')
      item.className = 'legend-item'
      const dot = document.createElement('span')
      dot.className = 'legend-dot'
      dot.style.background = ps.color
      item.append(dot, ps.label)
      legend.append(item)
    }
  }
  if (dotplot) {
    const NS = 'http://www.w3.org/2000/svg'
    const el = (tag, attrs = {}, text = null) => {
      const node = document.createElementNS(NS, tag)
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
      if (text !== null) node.textContent = text
      return node
    }
    const allPcts = [100]
    for (const w of eb.workloads) {
      for (const ps of plotSeries) {
        const p = speedPct(w.ratios?.[ps.key])
        if (p != null) allPcts.push(p)
      }
    }
    const maxPct = Math.max(150, Math.ceil((Math.max(...allPcts) + 20) / 25) * 25)
    const W = 760
    const padL = 128
    const padR = 54
    const padT = 22
    const padB = 30
    const rowH = 54
    const plotW = W - padL - padR
    const H = padT + eb.workloads.length * rowH + padB
    const xOf = p => padL + (Math.max(0, Math.min(maxPct, p)) / maxPct) * plotW
    const x100 = xOf(100)

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Speed Ratio (%) ドットプロット' })
    // Subtle background zones: left of 100% vs right of 100% (lmoon faster)
    svg.append(el('rect', { x: x100, y: padT, width: W - padR - x100, height: H - padT - padB, fill: '#e7f6f2', opacity: '0.55' }))
    svg.append(el('rect', { x: padL, y: padT, width: x100 - padL, height: H - padT - padB, fill: '#fff8ee', opacity: '0.45' }))

    // Gridlines and x-axis ticks
    const step = maxPct <= 200 ? 50 : 50
    for (let tick = 0; tick <= maxPct; tick += step) {
      const tx = xOf(tick)
      const isParity = tick === 100
      svg.append(el('line', {
        x1: tx, y1: padT, x2: tx, y2: H - padB,
        stroke: isParity ? '#192949' : '#d5dfee',
        'stroke-width': isParity ? '1.5' : '1',
        'stroke-dasharray': isParity ? '4 3' : 'none',
      }))
      svg.append(el('text', {
        x: tx, y: H - 10, 'text-anchor': 'middle',
        fill: isParity ? '#192949' : '#52617a',
        'font-size': '11', 'font-weight': isParity ? '700' : '400',
      }, tick + '%'))
    }
    svg.append(el('text', { x: x100 + 6, y: 14, fill: '#087867', 'font-size': '11', 'font-weight': '600' }, 'lmoon 高速 →'))
    svg.append(el('text', { x: x100 - 6, y: 14, 'text-anchor': 'end', fill: '#975314', 'font-size': '11', 'font-weight': '600' }, '← 対照高速'))

    eb.workloads.forEach((w, idx) => {
      const cy = padT + idx * rowH + rowH / 2
      svg.append(el('line', { x1: padL, y1: cy, x2: W - padR, y2: cy, stroke: '#e6ecf6', 'stroke-width': '1' }))
      svg.append(el('text', { x: padL - 10, y: cy + 4, 'text-anchor': 'end', fill: '#192949', 'font-size': '12', 'font-weight': '600' }, w.id))
      for (const ps of plotSeries) {
        const p = speedPct(w.ratios?.[ps.key])
        if (p == null) continue
        const cx = xOf(p)
        const py = cy + ps.dy
        svg.append(el('line', { x1: x100, y1: py, x2: cx, y2: py, stroke: ps.color, 'stroke-width': '2', opacity: '0.55' }))
        svg.append(el('circle', { cx, cy: py, r: '4.5', fill: ps.color, stroke: '#ffffff', 'stroke-width': '1.2' }))
        const anchor = cx > W - padR - 44 ? 'end' : 'start'
        const lx = anchor === 'end' ? cx - 8 : cx + 8
        svg.append(el('text', {
          x: lx, y: py + 3.5, 'text-anchor': anchor,
          fill: ps.color, 'font-size': '10.5', 'font-weight': '700',
        }, p.toFixed(1) + '%'))
      }
    })
    dotplot.append(svg)
  }

  // 3. Per-Workload Execution Time Horizontal Comparison Bars
  if (bars) {
    for (const w of eb.workloads) {
      const card = document.createElement('div')
      card.className = 'bar-card'
      const h4 = document.createElement('h4')
      h4.append(w.id + ' ')
      const sm = document.createElement('small')
      sm.textContent = '実行中央値 ms（短いほど高速）'
      h4.append(sm)
      card.append(h4)
      const passingMs = trackMeta
        .map(([k]) => w.tracks?.[k])
        .filter(t => t && t.status === 'pass' && typeof t.execMedianMs === 'number')
        .map(t => t.execMedianMs)
      const maxMs = passingMs.length ? Math.max(...passingMs) : 1
      for (const [key, label, color] of trackMeta) {
        const t = w.tracks?.[key]
        if (!t) continue
        const row = document.createElement('div')
        row.className = 'bar-row'
        const lbl = document.createElement('span')
        lbl.className = 'bar-label'
        lbl.textContent = label
        const track = document.createElement('div')
        track.className = 'bar-track'
        const fill = document.createElement('div')
        fill.className = 'bar-fill'
        fill.style.background = color
        const val = document.createElement('span')
        val.className = 'bar-val'
        if (t.status === 'pass' && typeof t.execMedianMs === 'number') {
          fill.style.width = Math.max(2, (t.execMedianMs / maxMs) * 100).toFixed(1) + '%'
          val.textContent = t.execMedianMs.toFixed(2) + ' ms'
        } else {
          fill.style.width = '0%'
          val.textContent = String(t.status || 'not_run').toUpperCase()
          val.classList.add('muted')
        }
        track.append(fill)
        row.append(lbl, track, val)
        card.append(row)
      }
      bars.append(card)
    }
  }

  // 4. Detailed Table with dedicated Speed Ratio (%) and Time Ratio (x) columns
  for (const w of eb.workloads) {
    for (const [key, label] of trackMeta) {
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

      const spdCell = tr.insertCell()
      const timeCell = tr.insertCell()
      if (t.status !== 'pass') {
        spdCell.textContent = '-'
        spdCell.className = 'muted'
        timeCell.textContent = t.reason || '-'
        timeCell.className = 'muted'
      } else if (key === 'lmoon-native') {
        const partsSpd = []
        const partsTime = []
        if (w.ratios?.lmoonNativeOverLyrenNative != null) {
          partsSpd.push('vs lyren ' + speedPct(w.ratios.lmoonNativeOverLyrenNative).toFixed(1) + '%')
          partsTime.push('vs lyren ' + w.ratios.lmoonNativeOverLyrenNative.toFixed(2) + '×')
        }
        if (w.ratios?.lmoonNativeOverMooncakesNative != null) {
          partsSpd.push('vs mc ' + speedPct(w.ratios.lmoonNativeOverMooncakesNative).toFixed(1) + '%')
          partsTime.push('vs mc ' + w.ratios.lmoonNativeOverMooncakesNative.toFixed(2) + '×')
        }
        spdCell.textContent = partsSpd.length ? partsSpd.join(' / ') : '出力一致'
        const bestPct = Math.max(
          speedPct(w.ratios?.lmoonNativeOverLyrenNative) ?? 0,
          speedPct(w.ratios?.lmoonNativeOverMooncakesNative) ?? 0
        )
        if (bestPct >= 100) spdCell.className = 'good'
        timeCell.textContent = partsTime.length ? partsTime.join(' / ') : '-'
      } else if (key === 'lmoon-js' && w.ratios?.lmoonJsOverMooncakesJs != null) {
        const p = speedPct(w.ratios.lmoonJsOverMooncakesJs)
        spdCell.textContent = 'vs mc(js) ' + p.toFixed(1) + '%'
        spdCell.className = p >= 100 ? 'good' : 'warn'
        timeCell.textContent = w.ratios.lmoonJsOverMooncakesJs.toFixed(2) + '×'
      } else {
        spdCell.textContent = t.outputMatched ? '基準 (出力一致)' : '不一致'
        spdCell.className = t.outputMatched ? 'muted' : 'bad'
        timeCell.textContent = '1.00×'
        timeCell.className = 'muted'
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
  let refCount = 0
  for (const w of eb.workloads) {
    const ref = w.mooncakesRef
    if (!ref) continue
    if (refCount++ > 0) pRef.append(' · ')
    pRef.append(w.id + ' → ', link(ref.url, ref.package + ' (' + ref.module + '@' + ref.version + ', ' + ref.license + ')'))
  }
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
