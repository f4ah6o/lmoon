import {writeFileSync, mkdtempSync, rmSync, mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {transpile} from '../_build/js/release/build/lmoon.js'
import {files, source, required, oracle} from './fixtures.mjs'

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
    const ref = oracle(file)
    const golden = ref?.stdout
    if (generated.startsWith('ERROR ')) {
      result.reason = generated.slice(6)
      console.log(file, result.reason)
      if (required.has(file)) errors++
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
        if (ref.value !== undefined) {
          // A program with no stdout still needs an observable value check.
          const probe = generated.replace('fn main {\n  ignore(', 'fn main {\n  println(')
          writeFileSync(join(tmp,'main.mbt'),probe)
          run('moon',['build','--target','js','--release'])
          const observed = run(process.execPath,['_build/js/release/build/generated.js'])
          if (observed !== golden + ref.value + '\n') throw Error('unexpected return value: '+observed)
          result.value = ref.value
        }
        result.status = 'matched'
        result.oracle = ref.oracle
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
