import {readFileSync, existsSync, writeFileSync, mkdtempSync, rmSync, mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {transpile} from '../_build/js/release/build/lmoon.js'
import {files, source} from './fixtures.mjs'

const expected = JSON.parse(readFileSync('scripts/expected.json'))
const values = {'next/tables.lyr':2310, 'next/arrays.lyr':28, 'next/steps.lyr':460, 'next/functions.lyr':48, 'next/owners.lyr':212}
const out = []
const tmp = mkdtempSync(join(tmpdir(), 'lmoon-'))
function run(cmd, args) {
  const r = spawnSync(cmd,args,{cwd:tmp,encoding:'utf8',timeout:10000,maxBuffer:1024*1024})
  if (r.status !== 0) throw Error(r.error?.message || r.stderr || r.stdout || String(r.signal))
  return r.stdout
}
let errors = 0
try {
  writeFileSync(join(tmp,'moon.mod'),'name = "test/generated"\n')
  writeFileSync(join(tmp,'moon.pkg'),'pkgtype(kind: "executable")\n')
  for (const file of files) {
    const result = {file, status:'unsupported'}
    out.push(result)
    const generated = transpile(source(file))
    const path = 'corpus/' + file.replace(/\.lyr$/, '.out')
    const golden = existsSync(path) ? readFileSync(path,'utf8') : expected[file]
    if (generated.startsWith('ERROR ')) {
      result.reason = generated.slice(6)
      console.log(file, result.reason)
      if (file in expected || ['guide/hello.lyr','guide/functions.lyr','guide/guards.lyr','guide/packets.lyr','guide/streams.lyr','guide/wrappers.lyr'].includes(file)) errors++
      continue
    }
    result.status = 'translated'
    try {
      writeFileSync(join(tmp,'main.mbt'),generated)
      run('moon',['build','--target','js','--release'])
      result.status = 'compiled'
      const stdout = run(process.execPath,['_build/js/release/build/generated.js'])
      if (golden !== undefined) {
        if (stdout !== golden) throw Error('expected ' + JSON.stringify(golden) + ', got ' + JSON.stringify(stdout))
        if (file in values) {
          // A program with no stdout still needs an observable value check.
          const probe = generated.replace('fn main {\n  ignore(', 'fn main {\n  println(')
          writeFileSync(join(tmp,'main.mbt'),probe)
          run('moon',['build','--target','js','--release'])
          const observed = run(process.execPath,['_build/js/release/build/generated.js'])
          if (observed !== golden + values[file] + '\n') throw Error('unexpected return value: '+observed)
          result.value = values[file]
        }
        result.status = 'matched'
        result.oracle = existsSync(path) ? 'upstream' : 'local'
      }
      console.log(file, result.status)
    } catch(error) {
      errors++
      console.error(file, error.message.slice(-1800), '\n', generated.slice(0,1400))
    }
  }
} finally { rmSync(tmp,{recursive:true,force:true}) }
mkdirSync('dist',{recursive:true})
writeFileSync('dist/cases.json', JSON.stringify(out))
console.log('Matched', out.filter(r=>r.status==='matched').length, '/', files.length)
if (errors) process.exitCode = 1
