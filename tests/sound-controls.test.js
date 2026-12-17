// The sound, music and volume controls (thread.js) show the sound's state as
// it is now, not as it was before the click, and the slider is never dead.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/thread.js", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const from = source.indexOf('  const music = $("#music");');
const to = source.indexOf("  return {\n    discoveries,");

function controls({ enabled }) {
  const make = () => {
    const on = {}, attributes = {};
    return { on, attributes, value: "", disabled: false, setAttribute: (k, v) => (attributes[k] = v), addEventListener: (k, f) => (on[k] = f) };
  };
  const el = { "#sound": make(), "#music": make(), "#volume": make() };
  const sound = { enabled, music: true, volume: 0.7, start() {}, setVolume(v) { this.volume = v; }, setEnabled(v) { this.enabled = v; }, setMusic(v) { this.music = v; } };
  const sync = new Function("$", "state", "signal", `${source.slice(from, to)}; return sync;`)((s) => el[s], { sound }, null);
  return { el, sound, sync };
}

test("turning the sound on wakes music and volume at once", () => {
  const { el, sound, sync } = controls({ enabled: false });
  assert.equal(el["#music"].disabled, true);
  sound.setEnabled(true);
  sync();
  assert.equal(el["#music"].disabled, false);
  assert.equal(el["#sound"].attributes["aria-pressed"], "true");
  // main.js syncs after it has changed the sound, not before.
  assert.match(main, /setEnabled\(!state\.sound\.enabled\);\s*state\.thread\.syncSound\(\)/);
});

test("the slider works with the sound off, and turns it on", () => {
  const { el, sound } = controls({ enabled: false });
  const volume = el["#volume"];
  assert.equal(volume.disabled, false);
  volume.value = "40";
  volume.on.input();
  assert.equal(sound.volume, 0.4);
  assert.equal(sound.enabled, true);
  assert.equal(el["#sound"].attributes["aria-pressed"], "true");
  assert.equal(el["#music"].disabled, false);
});
