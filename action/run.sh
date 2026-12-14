#!/usr/bin/env bash
# The steps of action.yml (SPEC §4.7), in a script so tests can run them.
#
#   run.sh guard   refuses pull_request_target with exit code 2 (AC10.3).
#   run.sh build   installs and builds layoutsweep in the action's own directory, with the pnpm
#                  version its package.json names, and installs Chromium with its system
#                  dependencies.
#   run.sh sweep   runs `check` on INPUT_URL joined with each line of INPUT_PATHS, or `diff`
#                  when INPUT_BASE_URL is set, appends the Markdown report to the job summary,
#                  and sets the step outputs `verdict` and `code`. It exits 0 itself, so the
#                  steps after it run; the action's last step exits with `code`.
#
# The reports go to $RUNNER_TEMP: layoutsweep.json, layoutsweep.md, and layoutsweep-report/ (the
# HTML report and its screenshots, uploaded as the `layoutsweep-report` artifact).
set -uo pipefail

ACTION_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ARTIFACT=layoutsweep-report

# pull_request_target runs with a token that can write to the repository and with the
# repository's secrets, while a layoutsweep job builds and serves the pull request's code.
guard() {
  if [ "${GITHUB_EVENT_NAME:-}" = pull_request_target ]; then
    echo "::error title=layoutsweep refuses pull_request_target::pull_request_target gives the job a token that can write to the repository, and a layoutsweep job runs the pull request's code. Run it on pull_request instead."
    exit 2
  fi
}

# Runs the pnpm that the action's package.json names, through npx, so the calling repository's
# own setup (its packageManager field, a pnpm on PATH) doesn't matter.
action_pnpm() {
  local pm
  pm=$(node -p 'require(process.argv[1]).packageManager' "$ACTION_DIR/package.json") || return 1
  npx --yes "$pm" "$@"
}

build() {
  cd "$ACTION_DIR" || return 1
  action_pnpm install --frozen-lockfile &&
    action_pnpm build &&
    action_pnpm exec playwright install --with-deps chromium
}

# Removes leading and trailing white space.
trim() {
  local s=$1
  s=${s#"${s%%[![:space:]]*}"}
  s=${s%"${s##*[![:space:]]}"}
  printf '%s' "$s"
}

# Splits INPUT_ARGS into words the way a shell does, with quotes and backslashes, but without
# running anything in it, into the array named $1. Its text never goes to the log: it can hold
# --cookie and --header values (SPEC §7).
split_args() {
  local -n words=$1
  words=()
  [ -n "$(trim "${INPUT_ARGS:-}")" ] || return 0
  local list
  list=$(mktemp) || return 1
  if ! printf '%s' "$INPUT_ARGS" | xargs printf '%s\0' >"$list" 2>/dev/null; then
    rm -f "$list"
    echo "::error title=layoutsweep::the args input has an unmatched quote"
    return 1
  fi
  mapfile -d '' -t words <"$list"
  rm -f "$list"
}

# Builds layoutsweep's arguments from the inputs into the array named $1.
command_line() {
  local -n out=$1
  local url
  url=$(trim "${INPUT_URL:-}")
  if [ -z "$url" ]; then
    echo "::error title=layoutsweep::the url input is required"
    return 1
  fi
  local -a paths=()
  local line
  while IFS= read -r line; do
    line=$(trim "$line")
    if [ -n "$line" ]; then paths+=("$line"); fi
  done <<<"${INPUT_PATHS:-/}"
  if [ ${#paths[@]} -eq 0 ]; then paths=(/); fi
  local base path
  base=$(trim "${INPUT_BASE_URL:-}")
  if [ -n "$base" ]; then
    out=(diff --base "$base" --head "$url")
    for path in "${paths[@]}"; do out+=(--path "$path"); done
  else
    out=(check)
    while [[ $url == */ ]]; do url=${url%/}; done
    for path in "${paths[@]}"; do
      while [[ $path == /* ]]; do path=${path#/}; done
      out+=("$url/$path")
    done
  fi
  local fail_on
  fail_on=$(trim "${INPUT_FAIL_ON:-}")
  if [ -n "$fail_on" ]; then out+=(--fail-on "$fail_on"); fi
  local -a extra=()
  split_args extra || return 1
  out+=("${extra[@]}")
}

sweep() {
  local dir=${RUNNER_TEMP:?RUNNER_TEMP must be set}
  local json=$dir/layoutsweep.json markdown=$dir/layoutsweep.md html=$dir/$ARTIFACT
  rm -rf "$json" "$markdown" "$html"
  local -a args=()
  local code
  if command_line args; then
    LAYOUTSWEEP_ARTIFACT=$ARTIFACT node "$ACTION_DIR/dist/cli.js" "${args[@]}" \
      --write "json=$json" --write "markdown=$markdown" --write "html=$html"
    code=$?
  else
    code=2
  fi
  local verdict=error
  if [ -s "$json" ]; then
    verdict=$(node -e 'const fs = require("node:fs");
      process.stdout.write(String(JSON.parse(fs.readFileSync(process.argv[1], "utf8")).verdict));' \
      "$json") || verdict=error
  fi
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    if [ -s "$markdown" ]; then
      cat "$markdown" >>"$GITHUB_STEP_SUMMARY"
    else
      printf 'layoutsweep exited %s without a report: see the log of its step.\n' "$code" \
        >>"$GITHUB_STEP_SUMMARY"
    fi
  fi
  printf 'verdict=%s\ncode=%s\n' "$verdict" "$code" >>"${GITHUB_OUTPUT:?GITHUB_OUTPUT must be set}"
  echo "verdict=$verdict"
}

case "${1:-}" in
  guard) guard ;;
  build) build ;;
  sweep) sweep ;;
  *)
    echo "usage: run.sh guard|build|sweep" >&2
    exit 2
    ;;
esac
