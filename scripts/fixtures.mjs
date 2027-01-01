import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
export const files = ['guide', 'next'].flatMap(dir =>
  readdirSync('corpus/' + dir).filter(f => f.endsWith('.lyr')).sort().map(f => dir + '/' + f))
export const source = f => readFileSync('corpus/' + f, 'utf8')
if (process.argv.includes('--embed')) {
  writeFileSync('corpus_test.mbt', files.map(f =>
    '///|\ntest "' + f + ' terminates" {\n  let src =\n' +
    source(f).split('\n').map(s => '    #|' + s).join('\n') +
    '\n  assert_true(@lmoon.transpile(src).length() > 0)\n}\n').join('\n'))
}
