import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
const html = readFileSync('site/index.html','utf8')
const json = JSON.stringify(JSON.parse(readFileSync('dist/report.json'))).replaceAll('<','\\u003c')
writeFileSync('dist/index.html',html.replace('__REPORT__',()=>json))
copyFileSync('site/dashboard.js','dist/dashboard.js')
writeFileSync('dist/.nojekyll','')
