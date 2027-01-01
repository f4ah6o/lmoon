// Coalesce edits made during a build so two MoonBit processes never share _build.
import {watch, readdirSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {join} from 'node:path'
let pending = false
let active = false
let timer
function start() {
  if (active) { pending = true; return }
  active = true
  console.log('Running compiler and corpus checks…')
  const child = spawn('bash',['scripts/verify.sh'],{stdio:'inherit'})
  child.on('close',code=>{
    console.log((code === 0 ? 'PASS' : 'FAIL')+' · watching for changes')
    active = false
    if (pending) { pending = false; start() }
  })
}
function subscribe(dir) {
  watch(dir,(_event,name)=>{
    if (!name || name==='corpus_test.mbt') return
    if (dir==='.' && !/(\.mbt|^moon\.pkg|^moon\.mod|\.mjs)$/.test(name)) return
    clearTimeout(timer)
    timer = setTimeout(start,250)
  })
  if (dir!=='.') {
    for (const entry of readdirSync(dir,{withFileTypes:true})) {
      if (entry.isDirectory()) subscribe(join(dir,entry.name))
    }
  }
}
for (const dir of ['.','scripts','corpus']) subscribe(dir)
start()
