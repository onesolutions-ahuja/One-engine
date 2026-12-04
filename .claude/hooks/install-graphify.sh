#!/usr/bin/env bash
# Puts the graphify tool on a fresh machine at the start of each Claude session.
# Never blocks the session: if the install fails, Claude falls back to graphify-out/GRAPH_REPORT.md.
command -v graphify >/dev/null 2>&1 && exit 0
pip install -q graphifyy >/dev/null 2>&1 \
  || pip install -q --break-system-packages graphifyy >/dev/null 2>&1 \
  || pip install -q --user graphifyy >/dev/null 2>&1
if command -v graphify >/dev/null 2>&1 || [ -x "$HOME/.local/bin/graphify" ]; then
  echo "graphify ready"
else
  echo "graphify not installed (no network for pip?). Use graphify-out/GRAPH_REPORT.md instead."
fi
exit 0
