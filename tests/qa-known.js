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

export const KNOWN = [];
