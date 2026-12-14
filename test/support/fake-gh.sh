#!/usr/bin/env bash
# A stand-in for `gh` in the action's tests: it records each call in $FAKE_GH_CALLS, copies the
# comment body it's given to $FAKE_GH_BODY, answers the comment list with $FAKE_GH_COMMENTS, and
# fails reads or writes with $FAKE_GH_READ_ERROR or $FAKE_GH_WRITE_ERROR.
printf '%s\n' "$*" >>"$FAKE_GH_CALLS"
for arg in "$@"; do
  case $arg in
    body=@*) cp "${arg#body=@}" "$FAKE_GH_BODY" ;;
  esac
done
case " $* " in
  *" --slurp "*)
    if [ -n "${FAKE_GH_READ_ERROR:-}" ]; then
      echo "gh: $FAKE_GH_READ_ERROR" >&2
      exit 1
    fi
    cat "$FAKE_GH_COMMENTS"
    ;;
  *)
    if [ -n "${FAKE_GH_WRITE_ERROR:-}" ]; then
      echo "gh: $FAKE_GH_WRITE_ERROR" >&2
      exit 1
    fi
    echo '{}'
    ;;
esac
