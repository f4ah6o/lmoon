import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {cpus,arch,platform} from 'node:os'
import {performance} from 'node:perf_hooks'
import {transpile} from '../_build/js/release/build/lmoon.js'
import {source} from './fixtures.mjs'

const cases = JSON.parse(readFileSync('dist/cases.json'))
const coverage = [...readFileSync('dist/coverage.txt','utf8').matchAll(/^(.+?): (\d+)\/(\d+)/gm)]
  .map(([,name,hit,count]) => ({name, hit:Number(hit), count:Number(count)}))
const total = coverage.find(c=>c.name==='Total')
if (!total || !total.count || total.hit / total.count < .90) throw Error('Compiler coverage missing or below 90%')
function measure(name, inputs, loops) {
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
  for (let i=0;i<3;i++) batch()
  const samples = []
  for (let i=0;i<15;i++) {
    const start = performance.now()
    let sum = 0
    for (let j=0;j<loops;j++) sum += batch()
    samples.push((performance.now()-start)/loops)
    if (sum !== size*loops || !size) throw Error('inconsistent output')
  }
  const sorted = [...samples].sort((a,b)=>a-b)
  return {name,lines,files:inputs.length,loops,samples,median:sorted[7],p90:sorted[13],rate:Math.round(lines*1000/sorted[7])}
}
const real = cases.filter(x=>x.status==='matched').map(x=>source(x.file))
const benchmarks = [measure('Verified corpus',real,10)]
for (const n of [50,500,5000,50000]) {
  const s = Array.from({length:n},(_,i)=>'let f'+i+' : u32 -> u32 :=\n  | n -> n * 2 + '+i+'\n').join('')
  benchmarks.push(measure('Synthetic', [s], Math.max(1,Math.floor(1000/n))))
}
const report = {
  sha:process.env.GITHUB_SHA || execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  run:process.env.GITHUB_RUN_ID, date:new Date().toISOString(),
  upstream:source('REVISION').trim(), cpu:cpus()[0].model, os:platform()+' '+arch(),
  moon:execFileSync('moon',['version'],{encoding:'utf8'}).split('\n')[0].split(' (')[0],
  node:process.version, coverage,cases,benchmarks
}
writeFileSync('dist/report.json',JSON.stringify(report,null,2))
console.log('REPORT '+JSON.stringify(report))
