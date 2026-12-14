#!/usr/bin/env bash
# Stop hook. If code, config, docs, fixtures or scripts changed since the last
# passing run, block the end of the turn while `pnpm check` (Biome, the type
# check, the build and every test) fails. It gives up after 3 blocked attempts
# in a row, so the human can take over. The human (never Claude) can pause it
# by creating .claude/state/allow-red.
set -uo pipefail

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
cd "$root" || exit 0
[[ -f package.json ]] || exit 0

state="$root/.claude/state"
mkdir -p "$state"
[[ -f "$state/allow-red" ]] && exit 0

session="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).session_id||"default")}catch{console.log("default")}})' 2>/dev/null || echo default)"
session="${session//[^A-Za-z0-9_-]/_}"
pass="$state/stop-gate.pass"
counter="$state/stop-gate.$session"

if [[ -f "$pass" ]]; then
  changed="$(find . \( -path ./.git -o -path ./node_modules -o -path ./dist -o -path ./.claude -o -path ./coverage -o -path ./test-results -o -path ./layoutsweep-report -o -path ./campaign/out \) -prune -o \
    \( -name '*.ts' -o -name '*.mts' -o -name '*.js' -o -name '*.mjs' -o -name '*.json' -o -name '*.html' -o -name '*.md' -o -name '*.sh' -o -name '*.yml' -o -name '*.yaml' -o -name pnpm-lock.yaml \) -newer "$pass" -print -quit)"
  [[ -z "$changed" ]] && exit 0
fi

touch "$pass.next"
if out="$(pnpm check 2>&1)"; then
  mv -f "$pass.next" "$pass"
  rm -f "$counter"
  exit 0
fi
rm -f "$pass.next"

attempts=$(( $(cat "$counter" 2>/dev/null || echo 0) + 1 ))
if (( attempts >= 3 )); then
  rm -f "$counter"
  exit 0
fi
echo "$attempts" > "$counter"
printf 'pnpm check failed (attempt %d of 3). Fix this before finishing:\n%s\n' \
  "$attempts" "$(printf '%s\n' "$out" | tail -n 60)" >&2
exit 2
