#!/usr/bin/env bash
# Is everything that landed between the built commit and current main a graphify bot commit?
#
# The graphify workflow commits graphify-out/** (GRAPH_REPORT.md, graph.json) to main after
# every push, with the message "chore: auto-update graphify graph [skip ci]". Those commits
# change nothing this repository deploys, so a release that started before one landed is still
# current. Anything else — any commit that touches a file outside graphify-out/, and any merge
# commit (a merge's own diff is empty and can carry real code from its parents) — is a real
# change and must keep refusing.
#
# usage: graphify-only-commits.sh <git-dir> <from-sha> <to-sha>
# exit 0  every commit in <from>..<to> only touches graphify-out/; prints: <n> graphify-only commit(s)
# exit 1  a real commit landed, or the range cannot be read; prints: <sha> <subject> [<path>]
# exit 2  bad arguments
set -Eeuo pipefail
[[ $# == 3 && "$2" =~ ^[0-9a-f]{40}$ && "$3" =~ ^[0-9a-f]{40}$ ]] || exit 2
git_dir=$1
from=$2
to=$3
git_in() {
  git -C "$git_dir" "$@"
}
commits=$(git_in rev-list --reverse "$from..$to" 2>/dev/null) || {
  echo "cannot read $from..$to"
  exit 1
}
checked=0
while read -r commit; do
  [[ -n "$commit" ]] || continue
  subject=$(git_in log -1 --format=%s "$commit" 2>/dev/null || true)
  # A merge commit can bring real code from its parents while its own diff is empty: never
  # treat one as a bot commit. <commit> <parent> ... is three words or more.
  parents=$(git_in rev-list --parents -n 1 "$commit" | wc -w)
  if [[ $parents -gt 2 ]]; then
    echo "$commit $subject [merge commit]"
    exit 1
  fi
  paths=$(git_in diff-tree --no-commit-id --name-only -r "$commit" 2>/dev/null || true)
  if [[ -n "$paths" ]]; then
    touched=$(printf '%s\n' "$paths" | grep -v -E '^graphify-out(/|$)' | head -n 1 || true)
    if [[ -n "$touched" ]]; then
      echo "$commit $subject [$touched]"
      exit 1
    fi
  fi
  checked=$((checked + 1))
done <<< "$commits"
echo "$checked graphify-only commit(s)"
exit 0
