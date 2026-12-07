#!/usr/bin/env bash
# The deploy rule: a bot-only move of main publishes, a real commit refuses.
# Real git repositories, the real helper the deploy worker calls.
set -Eeuo pipefail
SCRIPT="$(cd "$(dirname "$0")" && pwd)/graphify-only-commits.sh"
root="$(mktemp -d)"
trap 'rm -rf -- "$root"' EXIT
repo=$root/repo
git init -q "$repo"
git -C "$repo" config user.email deployer@example.com
git -C "$repo" config user.name Deploy Test
branch=$(git -C "$repo" symbolic-ref --short HEAD)
mkdir -p "$repo/src" "$repo/graphify-out"
printf 'export const app=1;\n' > "$repo/src/app.ts"
printf '{"nodes":[]}\n' > "$repo/graphify-out/graph.json"
git -C "$repo" add -A
git -C "$repo" commit -qm "feat: the release that is built"
base=$(git -C "$repo" rev-parse HEAD)

# main has not moved: nothing to judge, and the worker never gets here.
[[ $(bash "$SCRIPT" "$repo" "$base" "$base") == "0 graphify-only commit(s)" ]]

# The bot commits graphify-out only, with the message the workflow writes. Twice.
printf '{"nodes":[1]}\n' > "$repo/graphify-out/graph.json"
git -C "$repo" commit -qam "chore: auto-update graphify graph [skip ci]"
printf '# report\n' >> "$repo/graphify-out/GRAPH_REPORT.md"
git -C "$repo" add -A
git -C "$repo" commit -qm "chore: auto-update graphify graph [skip ci]"
bot_only=$(git -C "$repo" rev-parse HEAD)
[[ $(bash "$SCRIPT" "$repo" "$base" "$bot_only") == "2 graphify-only commit(s)" ]]

# A real code commit landed during the build: refuse, and name it.
printf 'export const app=2;\n' > "$repo/src/app.ts"
git -C "$repo" commit -qam "fix: a real change"
real=$(git -C "$repo" rev-parse HEAD)
if out=$(bash "$SCRIPT" "$repo" "$base" "$real"); then
  echo "A real code commit must refuse the release, got: $out" >&2
  exit 1
fi
[[ $out == "$real fix: a real change [src/app.ts]" ]] || {
  echo "The refusal must name the commit that landed, got: $out" >&2
  exit 1
}

# The bot's own message is not a pass: a [skip ci] commit that touches code still refuses.
printf 'y\n' >> "$repo/src/app.ts"
git -C "$repo" commit -qam "chore: auto-update graphify graph [skip ci]"
code_as_bot=$(git -C "$repo" rev-parse HEAD)
if out=$(bash "$SCRIPT" "$repo" "$base" "$code_as_bot"); then
  echo "A [skip ci] commit that touches src/ must refuse, got: $out" >&2
  exit 1
fi
[[ $out == *"[src/app.ts]" ]] || {
  echo "The refusal must name the file that changed, got: $out" >&2
  exit 1
}

# A merge commit is never assumed to be a bot commit (its own diff is empty).
git -C "$repo" checkout -q -b graphify-only-merge
printf '{"nodes":[2]}\n' > "$repo/graphify-out/extra.json"
git -C "$repo" add -A
git -C "$repo" commit -qm "chore: auto-update graphify graph [skip ci]"
git -C "$repo" checkout -q "$branch"
git -C "$repo" merge -q --no-ff graphify-only-merge -m "Merge graphify-only-merge"
merged=$(git -C "$repo" rev-parse HEAD)
if out=$(bash "$SCRIPT" "$repo" "$code_as_bot" "$merged"); then
  echo "A merge commit must refuse, got: $out" >&2
  exit 1
fi
[[ $out == *"[merge commit]" ]] || {
  echo "The refusal must name the merge commit, got: $out" >&2
  exit 1
}

# An unreadable range (a sha that is not in this clone) refuses rather than passes.
if out=$(bash "$SCRIPT" "$repo" "$(printf '9%.0s' {1..40})" "$merged"); then
  echo "An unreadable range must refuse, got: $out" >&2
  exit 1
fi

echo "Graphify-only deploy rule tests passed: bot-only publishes, real commit refuses."
