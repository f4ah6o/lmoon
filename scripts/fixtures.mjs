import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
export const files = ['guide', 'next'].flatMap(dir =>
  readdirSync('corpus/' + dir).filter(f => f.endsWith('.lyr')).sort().map(f => dir + '/' + f))
export const source = f => readFileSync('corpus/' + f, 'utf8')
const manifest = JSON.parse(source('blobs.json'))
for (const [file, sha] of Object.entries(manifest)) {
  const bytes = readFileSync('corpus/' + file)
  const got = createHash('sha256').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
  if (got !== sha) throw Error('Upstream fixture changed: '+file)
}
if (files.some(f=>!manifest[f])) throw Error('Update the pinned corpus manifest first')

const local = JSON.parse(readFileSync('scripts/expected.json'))
const interpreter = new Map()
const block = /^\$ exec --interpret ([\w-]+\.lyr)\n([\s\S]*?)^value (\(\)|\d+)\n\[0\]$/gm
for (const [,name,stdout,result] of source('next/transcript.txt').matchAll(block)) {
  interpreter.set('next/'+name,{stdout,oracle:'transcript',value:result==='()'?undefined:Number(result)})
}
if (interpreter.size !== 12) throw Error('Unexpected interpreter transcript')
export function oracle(file) {
  if (file.startsWith('next/')) return interpreter.get(file)
  const path = file.replace(/\.lyr$/, '.out')
  if (existsSync('corpus/'+path)) return {stdout:source(path),oracle:'upstream'}
  if (file in local) return {stdout:local[file],oracle:'local'}
}
export const required = new Set(JSON.parse(readFileSync('scripts/required.json')))
for (const f of required) {
  if (!files.includes(f) || !oracle(f)) throw Error('Missing required case or expectation: '+f)
}
if (process.argv.includes('--embed')) {
  writeFileSync('corpus_test.mbt', files.map(f =>
    '///|\ntest "' + f + '" {\n  let src =\n' +
    source(f).split('\n').map(s => '    #|' + s).join('\n') +
    '\n  let code = @lmoon.transpile(src)\n  assert_eq(code.has_prefix("ERROR "), '+!required.has(f)+')\n}\n').join('\n'))
}
