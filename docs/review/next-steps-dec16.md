# Where things stand, 16 December 2026, 17:15

Live: 9ee61db (master = magic-round2 = integrate-dec16). Merge, test and push from `.claude/worktrees/integrate-dec16`.

| Work | Branch | State | Next |
|---|---|---|---|
| Skip sea hidden by land (live renderer) | land-mask | built, hole test passing after fixes, last commit is a WIP save | finish its A/B table and hand back; merge if no holes and 0.8 ms off the forest |
| New island core | neon-core | land 3.3 ms forest, 1.8 shore, 2.9 from the sea; see CORE-NOTES.md | sun shadows through the same culling, then real ground, rock and bark |
| New sea | neon-ocean | round two: whole lab frame against today's 0.40 open, 0.41 storm, 0.59 boat, 0.72 back and night, 2.0 at the beach | open-sea foam is a white smudge, not lace; beach still 3 ms; back and night views |
| Frame reuse (TAAU) | radical | rejected on today's renderer; try again on the core, which has motion vectors | later |

Target from Sky: about 3 ms in every view, look about the same, then add realism; do not remove what would be added back.
Neon: `agy`, scripts in the session scratchpad (`neonocean/run2.sh`); conversation cb67dd7b-6ab3-4939-b080-c94dae553566 for the sea.
