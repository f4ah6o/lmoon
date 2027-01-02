import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {cpus,arch,platform} from 'node:os'
import {performance} from 'node:perf_hooks'
import {transpile} from '../_build/js/release/build/lmoon.js'
import {source,required} from './fixtures.mjs'

const WARMUP_RUNS = 3
const SAMPLE_COUNT = 15
const cases = JSON.parse(readFileSync('dist/cases.json','utf8'))
const coverage = [...readFileSync('dist/coverage.txt','utf8').matchAll(/^(.+?): (\d+)\/(\d+)/gm)]
  .map(([,name,hit,count]) => ({name, hit:Number(hit), count:Number(count)}))
const total = coverage.find(c=>c.name==='Total')
if (!total || !total.count || total.hit / total.count < .90) throw Error('Compiler coverage missing or below 90%')
const matchedCases = cases.filter(x=>x.status==='matched')
const requiredMatched = matchedCases.filter(x=>required.has(x.file)).length
if (requiredMatched !== required.size) throw Error(`Required cases matched ${requiredMatched}/${required.size}`)
function sha256Short(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}
function measure(id, kind, name, inputs, loops, inputDescriptor) {
  const lines = inputs.reduce((n,s)=>n+s.trimEnd().split('\n').length,0)
  function batch() {
    let bytes = 0
    for (const s of inputs) {
      const code = transpile(s)
      if (code.startsWith('ERROR ')) throw Error(code)
      bytes += code.length
    }
    return bytes
  }
  const size = batch()
  for (let i=0;i<WARMUP_RUNS;i++) batch()
  const samples = []
  for (let i=0;i<SAMPLE_COUNT;i++) {
    const start = performance.now()
    let sum = 0
    for (let j=0;j<loops;j++) sum += batch()
    samples.push((performance.now()-start)/loops)
    if (sum !== size*loops || !size) throw Error('inconsistent output')
  }
  const sorted = [...samples].sort((a,b)=>a-b)
  return {
    id,
    kind,
    name,
    lines,
    files:inputs.length,
    loops,
    warmup:WARMUP_RUNS,
    sampleCount:SAMPLE_COUNT,
    inputId:sha256Short(inputDescriptor),
    samples,
    median:sorted[7],
    p90:sorted[13],
    rate:Math.round(lines*1000/sorted[7]),
  }
}
const realFiles = matchedCases.map(x=>x.file)
const real = realFiles.map(f=>source(f))
const realDescriptor = 'corpus:' + realFiles.map((f,i)=>f+'='+sha256Short(real[i])).join(',')
const benchmarks = [measure('corpus-matched','real','Verified corpus',real,10,realDescriptor)]
for (const n of [50,500,5000,50000]) {
  const s = Array.from({length:n},(_,i)=>'let f'+i+' : u32 -> u32 :=\n  | n -> n * 2 + '+i+'\n').join('')
  const lines = n * 2
  benchmarks.push(measure(`synthetic-${lines}`,'synthetic','Synthetic',[s],Math.max(1,Math.floor(1000/n)),`synthetic:fn2line:${n}:${sha256Short(s)}`))
}
const cpuModel = cpus()[0]?.model || 'unknown'
const osInfo = platform()+' '+arch()
const moonVer = execFileSync('moon',['version'],{encoding:'utf8'}).split('\n')[0].split(' (')[0]
const upstreamRev = source('REVISION').trim()
const conditionKey = sha256Short(JSON.stringify({cpu:cpuModel,os:osInfo,moon:moonVer,node:process.version,upstream:upstreamRev}))
const execBench = existsSync('dist/exec-bench.json')
  ? JSON.parse(readFileSync('dist/exec-bench.json', 'utf8'))
  : null
const report = {
  sha:process.env.GITHUB_SHA || execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  run:process.env.GITHUB_RUN_ID || null,
  date:new Date().toISOString(),
  upstream:upstreamRev,
  cpu:cpuModel,
  os:osInfo,
  moon:moonVer,
  node:process.version,
  conditionKey,
  environment:{cpu:cpuModel,os:osInfo,moon:moonVer,node:process.version,runner:process.env.RUNNER_NAME || null},
  coverageSummary:{hit:total.hit,count:total.count,rate:Number((total.hit/total.count).toFixed(6)),gate:0.9,passed:total.hit/total.count>=0.9},
  exampleSummary:{
    total:cases.length,
    translated:cases.filter(c=>c.status!=='unsupported').length,
    compiled:cases.filter(c=>c.status==='compiled'||c.status==='matched').length,
    matched:matchedCases.length,
    requiredCount:required.size,
    requiredMatched,
  },
  coverage,cases,benchmarks,execBench
}
writeFileSync('dist/report.json',JSON.stringify(report,null,2))
console.log('REPORT '+JSON.stringify(report))
