#!/usr/bin/env bash
set -euo pipefail
mkdir -p dist
node scripts/fixtures.mjs --embed
trap 'rm -f corpus_test.mbt' EXIT
moon test --target js --enable-coverage
moon coverage report -f summary | tee dist/coverage.txt
moon build --target js --release
node lyren2moon.mjs corpus/guide/hello.lyr | grep -q 'println(v_letter)'
if echo 'let x :=' | node lyren2moon.mjs -; then exit 1; fi
node scripts/check.mjs
