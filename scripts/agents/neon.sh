#!/bin/bash
# One headless run of Gemini 4 Neon (Antigravity CLI, Sky's Google AI Pro plan).
#   bash scripts/agents/neon.sh <worktree> <brief.md> <log dir> "<writable paths, space separated>" [high|xhigh] [conversation id]
# Paths are relative to the worktree ("src/* tests/* NOTES.md"). A refused
# tool ends the run with no answer, so the brief must name what is allowed
# (the list below) and the run is resumed up to four times. Stops when the
# quota is out. Prints the conversation id: pass it to go on with that session.
# Neon cannot commit, build, serve or open a browser: the caller does.
export PATH="$HOME/.local/bin:$PATH"
tree=$(cd "${1:?}" && pwd); brief=$(cd "$(dirname "${2:?}")" && pwd)/$(basename "$2"); log=${3:?}; paths=${4:?}; effort=${5:-high}; id=$6
mkdir -p "$log"; log=$(cd "$log" && pwd)
root=$(cd "$(git -C "$tree" rev-parse --git-common-dir)/.." && pwd)
python3 -I - "$tree" "$root" "$paths" > "$log/settings.json" <<'PY'
import json,sys
tree,root,paths=sys.argv[1:]
cmds=["rg","grep","ls","cat","head","tail","sed -n","wc","find","sort","git log","git show","git diff","git status","git grep","npx vgpu check","npx vgpu docs","npx vgpu examples","node --test","npm run test:quick","npm run check:shader"]
print(json.dumps({"permissions":{"allow":[f"write_file({tree}/{p})" for p in paths.split()]+[f"read_file({root}/node_modules/*)",f"read_file({tree}/*)","read_url(*)"]+[f"command({c})" for c in cmds]}}))
PY
cd "$tree" || exit 1
opts=(--model "gemini-4-neon-$effort" --mode accept-edits --sandbox --settings "$log/settings.json" --output-format stream-json)
run() { if [ -n "$id" ]; then agy --conversation "$id" -p "$1" "${opts[@]}"; else agy -p "$1" "${opts[@]}"; fi >> "$log/log.ndjson" 2> "$log/err"; }
run "$(cat "$brief")"
[ -n "$id" ] || id=$(grep -oE '"conversation_id": ?"[^"]+"' "$log/log.ndjson" | tail -1 | grep -oE '[0-9a-f-]{36}')
for i in 1 2 3 4; do
  grep -q RESOURCE_EXHAUSTED "$log/err" && { echo "out of quota: $(tail -c 200 "$log/err")"; break; }
  grep -q "no output produced" "$log/err" || break
  echo "resume $i: $(tail -c 200 "$log/err" | tr '\n' ' ')"
  run "Your last run ended early, probably because a tool was refused. Avoid that tool and finish the brief."
done
echo "conversation $id"; git status --short | head -30; git diff --stat | tail -8; agy usage | head -2
