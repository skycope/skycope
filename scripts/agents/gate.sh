#!/bin/bash
# The deploy gate: full tests, shaders, build, on the current worktree.
#   caffeinate -i bash scripts/agents/gate.sh <log dir>
# Prints "suite exit 0", "shader exit 0", "build exit 0" when all pass.
out=${1:?log dir}; mkdir -p "$out"; git log --oneline -1
BOAT_SWEEP=1 nice -n 10 node --test --test-concurrency=2 --test-reporter=tap > "$out/suite.tap" 2>&1; echo "suite exit $?"
grep -E '^# (tests|pass|fail|todo)' "$out/suite.tap"; grep -E '^ *not ok' "$out/suite.tap" | grep -v TODO | head
nice -n 10 npm run -s check:shader > "$out/shader.log" 2>&1; echo "shader exit $?"
nice -n 10 npm run -s build > "$out/build.log" 2>&1; echo "build exit $?"
