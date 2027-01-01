const $ = id => document.getElementById(id)
const r = JSON.parse($('report').textContent)
const repo = 'https://github.com/f4ah6o/lmoon'
const num = n => n.toLocaleString('en-US')
const pct = (a,b) => (100*a/b).toFixed(1)+'%'
const matched = r.cases.filter(c=>c.status==='matched')
const upstream = matched.filter(c=>c.oracle!=='local').length
const total = r.coverage.find(x=>x.name==='Total')
const big = r.benchmarks.at(-1)
function link(url, text) {
  const a = document.createElement('a')
  a.href = url
  a.textContent = text
  return a
}
function meter(el, v, max, label) {
  el.max = max
  el.value = v
  el.setAttribute('aria-label',label)
}
$('meta').append(new Date(r.date).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})+' JST · ',
  link(repo+'/commit/'+r.sha,r.sha.slice(0,8)))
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
$('machine').textContent = [r.cpu,r.os,r.moon,'Node.js '+r.node].join(' · ')
for (const b of r.benchmarks) {
  const tr = $('results').insertRow()
  for (const v of [b.name==='Synthetic'?'合成':'実例 '+b.files+' 件',num(b.lines),b.median.toFixed(3),b.p90.toFixed(3),num(b.rate)]) tr.insertCell().textContent = v
  const cell = tr.insertCell()
  cell.className = 'bar'
  const bar = document.createElement('progress')
  meter(bar,b.rate,Math.max(...r.benchmarks.map(x=>x.rate)),'相対速度')
  cell.append(bar)
}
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
