import test from "node:test";
import assert from "node:assert/strict";
import { inventory, missing, PANEL, COATS } from "../scripts/inventory.mjs";

// Every seed of the panel keeps its islands, landmarks, animals and the
// cat's coat materials (scripts/inventory.mjs builds each world the way
// landscape.js does). A rule that quietly drops a colony fails here.
for (const seed of PANEL) {
  test(`seed ${seed} has its islands, places, animals and coats`, async () => {
    const inv = await inventory(seed);
    assert.ok(inv.penguins.count > 0, "no penguins");
    assert.ok(inv.coats && !inv.coats.error, `cat coats: ${inv.coats?.error}`);
    for (const coat of COATS) assert.equal(inv.coats[coat], true, `cat ${coat}`);
    assert.deepEqual(missing(inv), []);
  });
}
