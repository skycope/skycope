# Sky Cope · handover, 15 December 2026, 02:40 (Bangkok)

For the next lead session. Read this, then `docs/progress/status.js` (the board), then `docs/review/qa-register.md`.

## The rule that guides everything

Sky, 15 December: "performance is the overarching theme - this is what should guide everything."

- Every brief states its frame budget. Every change, visual or behavioural, comes back with an interleaved whole-frame A/B (`scripts/hw/ab.mjs`) in the scenes it touches; no A/B, no deploy.
- Rank work that frees frame time first. Spend on realism only from measured headroom (`docs/review/performance-pass.md`: about 7.8 ms spare in the forest, 5 to 7 swimming, 2 in a storm, little at sea).
- Debt from 14 December, to pay first: these went live WITHOUT an A/B and need one each (forest, shore, storm forest, swimming, sea-back, boat near shore, at Q0): the lighting and colour pass, the rebuilt camera (CPU), tide pool and animal wakes (wake shader worst case went from 37 to 61 trail segments per pixel), seals/penguins/birds (CPU), wisp (fixed 1/120 s substeps), floating-parts (+2,400 triangles on the far milkwood). Revert or fix anything that costs frames.
- The governor now sheds quality only when frames arrive late; verify that on a real display, and on a phone.

## State

- **Live:** `master` = `magic-round2` = `62997a5` plus this handover commit. 469 tests pass, 0 fail, 30 known findings tracked as `todo`. Six shaders validate. Build passes.
- **Branch model:** integrate on `magic-round2`, fast-forward `master` from it (Vercel deploys master). Sky authorised rolling deploys once tests are green.
- **Codex also commits to master** (it merged the seals and wisp branches overnight, and added `src/paw-contact.js`). Always `git fetch` and fast-forward before merging; never force-push.
- **Hub:** `docs/progress/index.html` (untracked on purpose, local only). The lead owns `docs/progress/status.js`; each agent writes `docs/progress/lanes/<lane>.js` inside its own worktree and the page reads it from there (`LANE_FILES` map at the top of the script in `index.html`). Format is documented at the top of `status.js`. Sky watches this page: keep it current.
- **Timeline:** `docs/timeline/index.html` (12 commits, Aug to Dec).

## Agents still running from the previous session (a new session cannot message them)

Each was told to commit, merge `magic-round2`, and write its report to `docs/review/handback/<lane>.md` on its branch. Check each branch for that file and for commits, review, then merge.

| Lane | Branch (worktree under `.claude/worktrees/`) | Doing |
|---|---|---|
| Sea | `worktree-agent-a08fdb433f44c2b5e` | Swimmer meniscus and foam line, animal wake look, pool rings, night glow and boat trail seams, lighthouse reflection, green swash band, surf on rocks. Reflections step is already merged. |
| Detail | `worktree-agent-a06283077d96eb213` | One projected-size rule for level of detail; wood cut-off mismatch (register QA-24); then about a third more land pixels. |
| Look 2 | `worktree-agent-a59aa29496f28164d` | Storm (QA-23), moonless night, low sun, overcast sky, animal cast shadows, QA-20, cat leftovers, lamp light at night. |

If a branch has no hand-back file, the agent was cut off (usage limit or network). Its commits are still there; start a new agent on the same brief from that branch. Briefs are in the previous session's transcript; the lane names above plus the register rows are enough to rewrite them.

After any cut-off, look for orphans before starting work: `ps -axo pid,etime,command | grep -E "headless=new|vite.js|scripts/(hw|qa|boat|sea)"` and kill by PID.

## How a branch gets merged

1. `git merge --no-ff <branch>`. Source usually merges cleanly; the shared census files conflict (`docs/review/qa-register.md`, `docs/review/qa/scan.json`, `scan.md`, `tests/qa-known.js`).
2. Resolve: union the register and `qa-known.js` (`git merge-file --union`), dedupe `qa-known.js` by `key`, take either side of `scan.json`/`scan.md`, then regenerate them with one full `node scripts/qa-scan.mjs` (5 min). Never hand-merge the scan files.
3. `BOAT_SWEEP=1 node --test` (2 to 5 min), `npm run check:shader`, `npm run build`.
4. Look at the agent's before/after images yourself before deploying anything visual.
5. Push `magic-round2:magic-round2 magic-round2:master`. Update the hub.

Better: ask each agent to merge `magic-round2` and regenerate the scan before handing back.

## What Sky asked for, and where it stands

The full list with states is `docs/progress/status.js`. Summary:

- **Live and seen by eye:** loading screen, see-through hull, boat camera faults, penguins vs boat, coast phantom rock, lighting and colour pass 1, cat shadow, continuous bark, island reflections.
- **Live, verified by census or tests only, nobody has looked:** rebuilt camera (needs Sky to play it), tide pool as real water, animal wakes, floating leaves and lanterns, seals/penguins/birds motion and scale, wisp motion. First job for a quiet machine: run `node scripts/qa-sweep.mjs <out>` and look at these.
- **In progress:** the three lanes above.
- **Not started:** up-close asset quality (leaf atlas, normal detail, low-poly animals; see `docs/review/architecture-review.md` section 4), one renderer (speed passes, materials do not match; `docs/review/performance-pass.md`), sound, weather, exploration, test-suite slimming, final HTML deck for Sky.

## Newest feedback from Sky (15 Dec, not yet acted on beyond forwarding)

Screenshots: `docs/review/feedback/2026-12-15-night-water-8.jpg`, `-9.jpg`.

- "the phosphorescent / water trails / boat trails could be a lot cooler"; "the boat trails clearly have major seams when zoomed out"; "this ripple is off character given the waves". Sent to the sea lane.
- "the reflections from the lighthouse at night look fake on the water". Sea lane.
- "does the boat have lights? seems weird". Look 2 lane (lamp light at night).
- "the dolphins / whales have zero water interactions or player interactions". Whale has wake marks now (unseen); dolphins have none; neither reacts to the player. Unassigned.
- "basically 0 wave / water interactions with the boat; water interactions need to be 100x better across the board". Sea lane has bow wave and stern wash; the boat does not yet ride or shed waves visibly. Largely open.
- "some of the sharp architectural edges are causing mega camera / cat movement glitches" (third image: cottage wall corner). Unassigned. The camera was rebuilt after this was likely observed; reproduce at the cottage and lighthouse corners first, then add census traces for building corners (`tests/qa-motion.js` `traces()`).
- "can this be more procedural? more fun to actually come back to rather than a one off novelty". Unassigned design question: night glow, trails and wildlife encounters should vary with tide, weather, moon and what the player does.

## Standing preferences (also in memory)

- QA across the board, not one feature; fix causes at the class level; every fix adds a census invariant.
- Lighting and colour are the top visual priority; real photographs are the reference; not washed out, not contrasty.
- Performance must not suffer. Measure with interleaved whole-frame A/B (`scripts/hw/ab.mjs`); pass timers overlap and must not be summed.
- Lean repo; delete bloat. Fable leads and researches, Opus agents implement.
- 16 GB laptop: check `memory_pressure` and `uptime` before launching agents; one Chrome per agent, killed by PID; no unattended loops.
- No published Artifacts; HTML is local files only. Box is read-only.

## Owed by the lead

1. Merge the three running lanes as they land.
2. Visual sweep of everything marked unseen; fix what it shows.
3. Slim the test suite. Slowest on a quiet machine: sound CPU budget 108 s, wet-sand paw contacts 66 s, three solidity seeds 34 to 64 s each, sound bus loudness tests about 57 s each, inventory per seed about 56 s, form-parts 43 s. Plan: fast default under 30 s, slow ones behind a pre-deploy flag, shorter replays where the same property holds.
4. Delete stale worktrees and merged branches (about 30 worktrees, 59 merged branches, 2.4 GB) now that the timeline exists. Sky agreed. Keep the three running lanes.
5. Stale `tests/qa-known.js` lines: the census gate prints "fixed" for entries the scan no longer finds; remove them after the next full scan.
6. Codex experiment branch `origin/perf/ocean-reuse-lab` (wave displacement cache behind a `wavecache` flag): the sea lane was asked to judge it.
7. Final deck for Sky: one local HTML page with what was found, fixed, measured and left, using real captures.

## November archive

The owner's earlier words, still the specification:

- "Make this site 10x more realistic, 10x more fun and magical to explore."
- "just make it more magical - beautiful colours magical elements and style and realism - not just 'look some random low res objects to check out'"
- "the point isn't 'overwhelm the user with random new glitchy elements' it's 'make the world way more fun and magical to interact with'"
- "all the new objects need to blend much more seamlessly into the environment. the animals too"
- "currently its slow and low res so the worst of both world" · "drive to the absolute frontier of compute cost vs realism"
