// Flicker in the joined frame on a GPU: a slow walk past near grass, grown
// shrubs and distant scrub (scripts/hw/flicker-walk.mjs). A pixel flashes
// when, followed along the motion vectors, it jumps one way for a frame and
// back the next. Limits are in flashing pixels per million per frame, at
// 880x550, about 1.4 times what the frame gives (runs vary by about 15%).
// Near the camera most counted pixels are leaf edges sliding over what is
// behind them, which the motion vectors cannot follow: those limits catch a
// regression (a capped level dropping rows gave several times more), not
// flicker as such. Add a camera by adding a shot to SHOTS.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// shot: [walk limit, white-flash limit] (ppm a frame).
const SHOTS = {
  "fgrass-2": [11500, 340],
  "grass-2.5": [1900, 40],
  "view-shore": [200, 15],
  "view-forest": [250, 12],
};

test("a slow walk past grass, shrubs and scrub hardly flickers", { timeout: 240000 }, () => {
  const out = mkdtempSync(join(tmpdir(), "flicker-"));
  execFileSync(process.execPath, [
    "scripts/hw/flicker-walk.mjs", "--out", out, "--mode", "walk", "--speed", "0.3", "--frames", "8",
    "--size", "880x550", "--only", Object.keys(SHOTS).join(","), "--label", "test",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  const results = JSON.parse(readFileSync(join(out, "flicker-test.json"), "utf8"));
  for (const r of results) {
    const [flash, white] = SHOTS[r.shot];
    assert.ok(r.flashPpm <= flash, `${r.shot}: ${r.flashPpm} ppm of pixels flash a frame (limit ${flash})`);
    assert.ok(r.whitePpm <= white, `${r.shot}: ${r.whitePpm} ppm flash to white a frame (limit ${white})`);
  }
});
