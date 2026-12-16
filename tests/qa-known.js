// The defects the census finds today, each with its row in
// docs/review/qa-register.md. The census tests fail on any finding of
// severity 2 or more that is NOT listed here (a new defect, or an old one
// in a new class), and carry one `todo` test per row here that turns green
// when the defect is fixed: then delete the row.
//
// The rule: every fix adds an invariant to the census (a rule in
// tests/qa-census.js or tests/qa-motion.js, or a row in its tables) and
// removes its line from this list. Nothing is added here to make a red
// test green without a register row saying why it is not being fixed now.
export const keyOf = (f) => `${f.rule}/${f.class}`;

export const KNOWN = [
  // QA-25: the calm rule's residue (tests/qa-camera.js, seeds 1847, 42, 1).
  { key: "camera-wander/camera:to-milkwood-0", id: 'QA-25', title: "what the calm rework leaves: the milkwood's skirt, the cottage's corners and long wall, a run through trunks" },
  { key: "camera-wander/camera:to-milkwood-3", id: 'QA-25', title: "what the calm rework leaves: the milkwood's skirt, the cottage's corners and long wall, a run through trunks" },
  { key: "camera-wander/camera:past-milkwood-l", id: 'QA-25', title: "what the calm rework leaves: the milkwood's skirt, the cottage's corners and long wall, a run through trunks" },
  { key: "camera-wander/camera:past-milkwood-r", id: 'QA-25', title: "what the calm rework leaves: the milkwood's skirt, the cottage's corners and long wall, a run through trunks" },
  { key: "camera-wander/camera:cottage-wall-a", id: 'QA-25', title: "what the calm rework leaves: the milkwood's skirt, the cottage's corners and long wall, a run through trunks" },
  { key: "camera-wander/camera:cottage-corner-2", id: 'QA-25', title: "what the calm rework leaves: the milkwood's skirt, the cottage's corners and long wall, a run through trunks" },
  { key: "camera-wander/camera:cottage-corner-3", id: 'QA-25', title: "what the calm rework leaves: the milkwood's skirt, the cottage's corners and long wall, a run through trunks" },
  { key: "camera-wander/camera:crest-across", id: 'QA-25', title: "what the calm rework leaves: the milkwood's skirt, the cottage's corners and long wall, a run through trunks" },
  // Wet sand needs a webbed-foot print, which the print system (built for
  // the cat's paw) has not got.
  { key: "interaction/penguins × wet sand", id: 'QA-02', title: "penguins leave no prints on wet sand (no webbed-foot print stamp)" },
  { key: "camera-bound/camera:orbit-while-running", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  { key: "camera-bound/camera:past-trunks", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  { key: "camera-bound/camera:round-milkwood", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  { key: "camera-bound/camera:through-penguins", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  { key: "camera-hitch/camera:weave-trunks", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  { key: "camera-hitch/camera:orbit-while-running", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  { key: "camera-hitch/camera:past-trunks", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  { key: "camera-hitch/camera:round-milkwood", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  { key: "camera-hitch/camera:through-penguins", id: 'QA-03', title: "what the continuous boom leaves: a crown skirt to the ground, a fast orbit at a run, the wreck ribs, close trunks" },
  // Residue after batches D/F (one or two frames on one seed each; see the register rows).
  { key: "jolt/seal", id: 'QA-04', title: "residue: one velocity jolt on one seed at one frame rate" },
  { key: "jolt/oystercatcher", id: 'QA-07', title: "residue: two velocity jolts on one seed at 120 Hz" },
  { key: "overlap/oystercatcher", id: 'QA-07', title: "residue: the pair stand together on one seed" },
  { key: "interaction/seals × shallows", id: 'QA-18', title: "seals now keep off water under 0.6 m; the probe meets them in the shallows only hauling out" },
  { key: "buried/penguin", id: 'QA-05', title: "penguins pop vertically at the waterline and tremble" },
  { key: "jolt/penguin", id: 'QA-05', title: "penguins pop vertically at the waterline and tremble" },
  { key: "placement/penguin", id: 'QA-19', title: "animal homes overlap the landmarks' zones" },
  { key: "seam/bark-along", id: 'QA-22', title: "bark breaks at every trunk segment ring" },
  { key: "seam/bark-round", id: 'QA-22', title: "bark breaks at every trunk segment ring" },
  // The sweep's new rules (draft, overlap, placement, seam) found these on
  // the merged tree; their register rows existed without lines here.
  // Plant forms and organ placement (flora lane, stage 0).
  // Organs drawn far beyond the wood or plant that carries them (rule
  // carrier): wood goes at a pixel's width, foliage and heads at a pixel and a
  // half of their own size. Needs the LOD tables (src/forest.js), not the forms.
  { key: "carrier/needles", id: 'QA-F3', title: "organs drawn farther than what carries them (crowns and heads hang where their wood has gone)" },
  { key: "carrier/protea", id: 'QA-F3', title: "organs drawn farther than what carries them (crowns and heads hang where their wood has gone)" },
  { key: "carrier/pincushion", id: 'QA-F3', title: "organs drawn farther than what carries them (crowns and heads hang where their wood has gone)" },
  { key: "carrier/fronds", id: 'QA-F3', title: "organs drawn farther than what carries them (crowns and heads hang where their wood has gone)" },
  { key: "carrier/succulents", id: 'QA-F3', title: "organs drawn farther than what carries them (crowns and heads hang where their wood has gone)" },
  // Three tufts under a walkable surface 1.2 m above the soil, 10 m from the
  // milkwood (seed 1847): found since the host rule began; not a placement
  // the flora pass changed.
  { key: "host/turf", id: 'QA-F2', title: "organs placed beside their host instead of on it" },
];
