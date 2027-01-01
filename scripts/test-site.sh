#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp dist/{index.html,dashboard.js} "$tmp"
cat >> "$tmp/dashboard.js" <<'JS'
function check(ok) { if (!ok) throw Error('dashboard assertion failed') }
check(document.documentElement.scrollWidth <= window.innerWidth)
check($('list').rows.length === r.cases.length && $('results').rows.length === 5)
document.querySelector('[data-filter="unsupported"]').click()
check($('list').rows.length === r.cases.filter(c=>c.status==='unsupported').length)
document.querySelector('[data-filter="all"]').click()
$('search').value = 'frames.lyr'
$('search').dispatchEvent(new Event('input'))
check($('list').rows.length === 1)
document.title = 'Dashboard passed'
JS
for width in 390 1280; do
  google-chrome --headless --no-sandbox --disable-gpu --window-size="$width,960" --dump-dom "file://$tmp/index.html" > "$tmp/page"
  grep -q '<title>Dashboard passed</title>' "$tmp/page"
  echo "Dashboard PASS at $width"
done
