#!/usr/bin/env node
import {readFileSync, writeFileSync} from 'node:fs'
import {transpile} from './_build/js/release/build/lmoon.js'

const [input, flag, dest, ...extra] = process.argv.slice(2)
if (!input || (flag !== undefined && (flag !== '-o' || !dest || extra.length))) {
  console.error('usage: node lyren2moon.mjs INPUT.lyr|- [-o OUTPUT.mbt]')
  process.exit(2)
}
try {
  const code = transpile(readFileSync(input === '-' ? 0 : input, 'utf8'))
  if (code.startsWith('ERROR ')) throw Error(code.slice(6))
  if (dest) writeFileSync(dest, code)
  else process.stdout.write(code)
} catch (error) {
  console.error(input + ': ' + error.message)
  process.exitCode = 1
}
