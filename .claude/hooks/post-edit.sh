#!/usr/bin/env bash
# PostToolUse hook for Edit and Write. Formats and lints an edited TypeScript,
# JavaScript or JSON file with Biome, and checks shell scripts with `bash -n`.
# The demo fixture, recorded snapshots and golden files are test data and are
# never touched. Exit 2 shows the problems to Claude; exit 0 reports nothing.
set -euo pipefail

command -v node >/dev/null 2>&1 || exit 0
file="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log((JSON.parse(s).tool_input||{}).file_path||"")}catch{console.log("")}})' 2>/dev/null || true)"

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
[[ -n "$file" && -f "$file" ]] || exit 0
[[ "$file" == "$root"/* ]] || exit 0
case "$file" in
  "$root"/fixtures/*|"$root"/test/snapshots/*|"$root"/test/golden/*) exit 0 ;;
esac
cd "$root"

case "$file" in
  *.ts|*.mts|*.js|*.mjs|*.json)
    [[ -x node_modules/.bin/biome ]] || exit 0
    if ! out="$(node_modules/.bin/biome check --write "$file" 2>&1)"; then
      printf 'biome check reported problems in %s:\n%s\n' "$file" "$(printf '%s\n' "$out" | tail -n 40)" >&2
      exit 2
    fi
    ;;
  *.sh)
    if ! out="$(bash -n "$file" 2>&1)"; then
      printf 'bash -n found a syntax error in %s:\n%s\n' "$file" "$out" >&2
      exit 2
    fi
    ;;
esac
exit 0
