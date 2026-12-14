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
  // Wet sand needs a webbed-foot print, which the print system (built for
  // the cat's paw) has not got.
  { key: "interaction/penguins × wet sand", id: 'QA-02', title: "penguins leave no prints on wet sand (no webbed-foot print stamp)" },
  { key: "camera-hitch/camera:downhill-run", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "camera-hitch/camera:orbit-fast", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "camera-hitch/camera:orbit-while-running", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "camera-hitch/camera:past-trunks", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "camera-hitch/camera:round-beacon", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "camera-hitch/camera:round-milkwood", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "camera-hitch/camera:round-pool", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "camera-hitch/camera:through-penguins", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "camera-hitch/camera:weave-trunks", id: 'QA-03', title: "the camera jolts where the boom meets trunks, timbers and walls" },
  { key: "buried/seal", id: 'QA-04', title: "seals snap between states (leap, swim, climb, haul)" },
  { key: "heading-snap/seal", id: 'QA-04', title: "seals snap between states (leap, swim, climb, haul)" },
  { key: "speed/seal", id: 'QA-04', title: "seals snap between states (leap, swim, climb, haul)" },
  { key: "teleport/seal", id: 'QA-04', title: "seals snap between states (leap, swim, climb, haul)" },
  { key: "buried/penguin", id: 'QA-05', title: "penguins pop vertically at the waterline and tremble" },
  { key: "jitter/penguin", id: 'QA-05', title: "penguins pop vertically at the waterline and tremble" },
  { key: "speed/penguin", id: 'QA-05', title: "penguins pop vertically at the waterline and tremble" },
  { key: "teleport/penguin", id: 'QA-05', title: "penguins pop vertically at the waterline and tremble" },
  { key: "buried/oystercatcher", id: 'QA-07', title: "shore birds and critters: snap turns, landing snaps, walking through boulders, drawn at life size" },
  { key: "buried/standing-gull", id: 'QA-07', title: "shore birds and critters: snap turns, landing snaps, walking through boulders, drawn at life size" },
  { key: "heading-snap/butterfly", id: 'QA-07', title: "shore birds and critters: snap turns, landing snaps, walking through boulders, drawn at life size" },
  { key: "heading-snap/standing-gull", id: 'QA-07', title: "shore birds and critters: snap turns, landing snaps, walking through boulders, drawn at life size" },
  { key: "scale/oystercatcher", id: 'QA-07', title: "shore birds and critters: snap turns, landing snaps, walking through boulders, drawn at life size" },
  { key: "scale/standing-gull", id: 'QA-07', title: "shore birds and critters: snap turns, landing snaps, walking through boulders, drawn at life size" },
  { key: "speed/standing-gull", id: 'QA-07', title: "shore birds and critters: snap turns, landing snaps, walking through boulders, drawn at life size" },
  { key: "grounding/shoots", id: 'QA-08', title: "leaf clumps hang clear of any branch" },
  { key: "parts/milkwood", id: 'QA-08', title: "leaf clumps hang clear of any branch" },
  { key: "parts/boat", id: 'QA-09', title: "the beached boat's lantern is in separate floating pieces" },
  { key: "pop-in/fronds", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "pop-in/ground-detail", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "pop-in/reeds", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "pop-in/rock", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "pop-in/shoots", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "pop-in/shrubs", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "pop-in/succulents", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "pop-in/turf", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "pop-in/wood", id: 'QA-10', title: "plants and rocks fill in at sizes the eye resolves" },
  { key: "jolt/wisp", id: 'QA-16', title: "the wisp darts at accelerations no drifting light has, and more so at higher frame rates" },
  // The sweep's new rules (draft, overlap, placement, seam) found these on
  // the merged tree; their register rows existed without lines here.
  { key: "speed/oystercatcher", id: 'QA-07', title: "shore birds and critters: snap turns, landing snaps, walking through boulders, drawn at life size" },
  { key: "floating/seal", id: 'QA-18', title: "swimmers lie on top of the sea: seals at under half draft, penguins with the underside clear" },
  { key: "floating/penguin", id: 'QA-18', title: "swimmers lie on top of the sea: seals at under half draft, penguins with the underside clear" },
  { key: "overlap/seal", id: 'QA-18', title: "swimmers lie on top of the sea: seals at under half draft, penguins with the underside clear" },
  { key: "placement/penguin", id: 'QA-19', title: "animal homes inside a landmark's zone" },
  { key: "placement/seal", id: 'QA-19', title: "animal homes inside a landmark's zone" },
  { key: "placement/tortoise", id: 'QA-19', title: "animal homes inside a landmark's zone" },
  { key: "seam/bark-along", id: 'QA-22', title: "the bark pattern restarts at each trunk segment join" },
  { key: "seam/bark-round", id: 'QA-22', title: "the bark pattern restarts at each trunk segment join" },
];
