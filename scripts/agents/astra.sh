#!/bin/bash
# One headless run of GPT-6.3 Astra through the Codex inside the ChatGPT app
# (Sky's ChatGPT plan). The `codex` on the PATH is too old for this model.
#   bash scripts/agents/astra.sh <worktree> <brief.md> <log dir> [read-only|workspace-write] [low|medium|high|xhigh|max]
# The answer is <log dir>/last.md. Its sandbox holds it to the worktree, so
# it cannot commit (a worktree's git folder lies outside) and has no
# network: the caller commits, builds, serves and times.
# Seen working on 17 Dec 2026 read-only; workspace-write is not yet tried.
codex="/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
tree=$(cd "${1:?}" && pwd); brief=${2:?}; log=${3:?}; sandbox=${4:-read-only}; effort=${5:-high}
mkdir -p "$log"
"$codex" exec -C "$tree" -m gpt-6.3-astra -c model_reasoning_effort="\"$effort\"" --sandbox "$sandbox" --json -o "$log/last.md" "$(cat "$brief")" < /dev/null > "$log/log.jsonl" 2> "$log/err"
echo "exit $?"; grep -oE '"error":\{.{0,250}' "$log/log.jsonl" | tail -1; tail -1 "$log/log.jsonl" | cut -c1-300
git -C "$tree" status --short | head -30; git -C "$tree" diff --stat | tail -8
