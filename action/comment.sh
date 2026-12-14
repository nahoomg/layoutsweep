#!/usr/bin/env bash
# The comment step of action.yml (SPEC §4.7 step 6, AC10.2): keeps one layoutsweep comment on
# the pull request. It updates the bot comment that starts with the Markdown report's marker, or
# creates one, through `gh api`. When it can't, it warns and exits 0, so the job's result stays
# layoutsweep's: a pull request from a fork gets a read-only token.
#
# Environment: REPORT (the Markdown report), PR_NUMBER, GH_TOKEN, and the runner's
# GITHUB_EVENT_NAME and GITHUB_REPOSITORY.
set -uo pipefail

MARKER='<!-- layoutsweep-report -->'

warn() {
  echo "::warning title=layoutsweep::$1"
}

# Explains a failed `gh api` call from its error output, in $1.
failed() {
  if grep -q 'HTTP 403' <<<"$1"; then
    warn "couldn't comment: the token is read-only. Pull requests from forks get a read-only token, and the workflow needs 'permissions: pull-requests: write'. The report is in the job summary."
  else
    warn "couldn't comment on the pull request: $(head -n 1 <<<"$1")"
  fi
}

# Prints the ID of the first bot comment that starts with the marker, from `gh api --paginate
# --slurp` output on stdin, or nothing.
find_comment() {
  node -e 'let text = "";
    process.stdin.on("data", (d) => (text += d)).on("end", () => {
      const comments = JSON.parse(text).flat();
      const found = comments.find((c) => c.user?.type === "Bot" &&
        typeof c.body === "string" && c.body.startsWith(process.argv[1]));
      process.stdout.write(found === undefined ? "" : String(found.id));
    });' "$MARKER"
}

main() {
  if [ "${GITHUB_EVENT_NAME:-}" != pull_request ]; then
    echo "layoutsweep comments only on pull_request events, not ${GITHUB_EVENT_NAME:-this one}."
    return 0
  fi
  local report=${REPORT:?REPORT must be set} repo=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must be set}
  local pr=${PR_NUMBER:-}
  if [ -z "$pr" ]; then
    warn "couldn't comment: the event has no pull request number"
    return 0
  fi
  if [ ! -s "$report" ]; then
    warn "couldn't comment: layoutsweep wrote no Markdown report"
    return 0
  fi
  local errors listed id
  errors=$(mktemp) || return 1
  if ! listed=$(gh api --paginate --slurp "repos/$repo/issues/$pr/comments?per_page=100" 2>"$errors"); then
    failed "$(cat "$errors")"
    rm -f "$errors"
    return 0
  fi
  if ! id=$(find_comment <<<"$listed"); then
    warn "couldn't comment: the list of comments wasn't JSON"
    rm -f "$errors"
    return 0
  fi
  if [ -n "$id" ]; then
    if gh api -X PATCH "repos/$repo/issues/comments/$id" -F "body=@$report" >/dev/null 2>"$errors"; then
      echo "Updated the layoutsweep comment $id."
    else
      failed "$(cat "$errors")"
    fi
  elif gh api -X POST "repos/$repo/issues/$pr/comments" -F "body=@$report" >/dev/null 2>"$errors"; then
    echo "Commented on pull request #$pr."
  else
    failed "$(cat "$errors")"
  fi
  rm -f "$errors"
}

main
