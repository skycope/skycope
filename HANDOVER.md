# Skycope · handover to the next lead session, 17 December 2026

Read this, then the hand-back named in each row you take up. Memory (`MEMORY.md`) holds Sky's standing preferences.

## Your job: direct, do not build

Sky, 17 December: "i want the next session just handing tasks to astra 3.6 and also neon and other opus 5.5 agents as needed, managing context / resources / orchestrating like a boss."

- You brief, review, merge, deploy and talk to Sky. Others write the code and do the long reading. Small fixes (a few lines, cause known) are fine to do yourself when a hand-over would cost more.
- Guard your own context: the last session ran out of it. Ask for short hand-backs with the detail in a file, read diffs with `--stat` first, crop pictures, keep logs out of the chat.
- Every result is a claim until checked. Look at the pictures yourself, rerun the number that decides, run the gate before every deploy. Three times on 16 December a picture showed a fault that all tests had passed.

## Who to use for what

| Who | How to run | Good for | Limits |
|---|---|---|---|
| **Opus 5.5 agents** | Agent tool, `model: "opus"` | Work in the real game with a browser: reproduce, fix the cause, time, film, hand back | Shares Sky's Claude limit: on 16 December three agents at once used it up in about five hours |
| **Gemini 4 Neon** | `scripts/agents/neon.sh` | Large new pieces from a clear brief, shaders, visual design. Built the loading screen, the island core and the new sea | Sky's Google AI Pro plan: a 5-hour quota (three sessions at top effort emptied it in about 40 minutes) and a weekly one (67% left on 17 December, resets 23 December). No browser, no builds, no commits. A refused tool ends its run. Prefer `high` to `xhigh` |
| **GPT-6.3 Astra** | `scripts/agents/astra.sh` | Sky's "Astra 3.6" is taken to be this one. New here: start it on one contained job and a review of someone else's diff, and compare | Sky's ChatGPT plan, shared with their own Codex use. Read-only runs are tested; `workspace-write` is not. No network, no commits |

All three launchers were run once on 17 December and answered. Write one brief per job: goal and why, the worktree, what is measured, what failed before, what is off limits, how it will be judged, what to hand back. Give each writer its own worktree, and no two the same files. You commit for Neon and Astra.

## Live

`master` = 9ee61db (skycope.co.za), all of Sky's reports from 16 December fixed. Integrate, test and push from `.claude/worktrees/integrate-dec16` (branch `integrate-dec16`, also pushed as `magic-round2`). Sky's main checkout may be in use by Codex: do not work in it.

**To ship:** merge into `integrate-dec16`; `npm run test:quick` (5 s); for anything drawn, a paired A/B (`scripts/hw/ab.mjs`, builds from `build-ref.mjs`) and before/after pictures you have looked at; `caffeinate -i bash scripts/agents/gate.sh <log dir>` (about 2.5 min, all three must exit 0); `git fetch`; push to `magic-round2` and `master`, never forced; check the Vercel status with `gh api repos/skycope/skycope/commits/<sha>/status`. Sky allows deploys without asking once the gate is green.

## Work in hand

The goal, from Sky: about 3 ms for a whole frame in every view on this M4, looking about the same, then add realism; "dont remove stuff you'd just have to re-add". Today's game: shore 6, forest 8.5, storm 9 to 10, boat and the view back from the sea 12 to 17 ms.

| # | Work | Worktree and notes | State | Next | Suggested |
|---|---|---|---|---|---|
| 1 | **Skip sea hidden by land** (live game) | `land-mask`, `docs/review/handback/land-mask.md` | Forest −0.74 ms, storm −0.76. The final build is untimed on night, swim, sea, boat and seaback; 21 rare one-pixel holes on seed 42 unexplained; pictures not compared. All measured on battery. Its last two commits are local only: auto mode refused the agent's push | Finish those checks on mains power, then merge | Opus |
| 2 | **New island core** | `neon-core`, `CORE-NOTES.md` | Land only: forest 3.3 ms, storm 3.3, shore 1.8, seaback 2.9 (2.1, 2.1, 1.3, 2.1 at half the pixels). No shadows, no real surfaces | Sun shadows through the same culling; then the real sand, rock and bark, baked where they never change | Opus or Astra |
| 3 | **New sea** | `neon-ocean`, `SEA-NOTES.md`, `scripts/hw/sea-bench.mjs` | Whole lab frame against today's: open 0.40, storm 0.41, boat 0.59, back and night 0.72, beach 2.0 | Foam is a smudge, not lace; beach cost; back and night; then try `?sea=mesh` in the game | Neon, conversation cb67dd7b-6ab3-4939-b080-c94dae553566 |
| 4 | **Join 2 and 3** into one frame with shared depth, sky and clouds | none yet | Not started: the first honest number against 3 ms | Needs a short design first: who owns the frame, the depth format, how the cat, animals, boat and magic come across | Design by Astra and Neon separately, you choose |
| 5 | Frame reuse (TAAU) | `radical`, `docs/review/perf/taau16.md` | Rejected on today's renderer: 4 to 30% faster, swimming 5% slower, softer in motion | Try again on the core, which has motion vectors | later |
| 6 | Boat floats as a body; boat trails, spray, glow | `water-dec16` | Merged together but not shipped: the float test fails (keel clear of the water in 40% of frames, seed 1847) | Fix that, then look at it in storm and calm | Opus |
| 7 | Labyrinth | `agent-abd9b415f590e0300`, `src/roots-maze.js` | Maze generator only; the scene host is live | Hold: Neon would drop it, the last lead preferred the undersea world first. Sky has not decided | ask Sky |

Also waiting, in rough order of what a player sees: plants up close (flat, hard-edged leaves), new coastlines and hills per visit (`docs/review/worlds-study.md` stage 3), moonless nights too dark, the storm sea still turquoise, whale and dolphin reactions, invented plants per island, sound and exploration. Small leftovers are in each hand-back and in `docs/review/qa-register.md`. Sky has been asked for a slower machine to test on and has not answered.

**Performance over time, as a chart:** Sky asked for it on 16 December and it is still owed. Ten versions from 28 September on have the hooks `ab.mjs` needs (e1ae2cc, af71975, f66684f, 0bfe251, 6cf1ab4, bad9eec, 2a17cd7, ea39792, 87ad790, 9ee61db). Time each against today's build on the same views, on a quiet machine. A local HTML page.

## The laptop

16 GB, shared with Sky's own work and at times Codex. It ran flat on 16 December.

- Two or three agents at once, counting Neon and Astra. Check `memory_pressure | tail -1` (over 45% free), `pmset -g batt` and `df -h` before starting one. Below about 20% and not charging, start nothing.
- One headless Chrome at a time across everyone: wait on `pgrep -f "MacOS/[G]oogle Chrome --headless=new"`, at most five minutes. (A plain `headless=new` also matches waiting shells and never clears.) Kill by PID, never by pattern. Give each agent its own ports.
- Timings on battery or under load are only good as paired ratios.
- Disk: 14 GB free. The last session's scratch folder, `/private/tmp/claude-502/s/920403901238/scratchpad`, holds 6.6 GB of builds and browser profiles that nothing needs after item 1 (its `landmask/builds` are used there). About 30 old worktrees remain; several hold unmerged or uncommitted work, so check each, and use `git worktree remove` without force.
- After a usage limit or a sleep: look for leftover servers, commit what agents left, then resume.

## Talking to Sky

Plain words, short, the result first; tables are welcome. They play the game and send screenshots: those reports come first, and each is a sample of a class of fault. Say what is live and what is not, what is measured and what is a guess. Show pictures by opening them on their screen, and serve a local link for anything that moves. The board is `docs/progress/status.js` in the main checkout (untracked, local): keep it current. No published artifacts.
