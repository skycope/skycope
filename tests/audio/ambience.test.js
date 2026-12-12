import test from "node:test";
import assert from "node:assert/strict";
import { OfflineAudioContext } from "./sim.js";
import { createSound } from "../../src/sound.js";
import { swellUniform } from "../../src/swell.js";
import { ISLAND } from "../../src/terrain.js";

function audition(seconds) {
  const ctx = new OfflineAudioContext(2, 48000 * seconds, 48000);
  const sound = createSound({ context: ctx, storage: null, seed: 1847 });
  sound.setMusic(false);
  sound.start();
  return { ctx, sound, ...sound._qa };
}

test("the sea loop crosses into the next noise sample without repeating its crossfade", () => {
  const { beds } = audition(1);
  const src = beds.beds.sea.sources[0];
  const samples = src.buffer.getChannelData(0);
  const next = Math.round(src.loopStart * src.buffer.sampleRate);
  assert.ok(next > 0 && next < samples.length / 10);
  assert.equal(samples.at(-1), samples[next - 1]);
});

test("the two stretches of surf turn with the lens even when the boom stays still", () => {
  const { ctx, sound, beds, core } = audition(2);
  const windVector = [3, 4];
  const scene = {
    windVector, wind: 5, shore: 0, sea: 1, seaPan: 0,
    cat: { x: ISLAND.x, z: ISLAND.z + 62, y: 0 },
    swell: swellUniform(1847, windVector),
  };
  const hear = (yaw, end) => {
    while (ctx.currentTime < end) {
      sound.update({ ...scene, camera: { yaw: 0, azimuth: yaw - Math.PI / 4 }, time: ctx.currentTime });
      ctx.renderUntil(Math.min(end, ctx.currentTime + 1 / 30));
    }
    assert.equal(core.listener.yaw, yaw);
    return [beds.beds.surf.pan.pan.value, beds.beds.farSurf.pan.pan.value];
  };
  const [left, right] = hear(0, 1);
  const [backLeft, backRight] = hear(Math.PI, 2);
  assert.ok(left > 0.5 && right < -0.5);
  assert.ok(backLeft < -0.5 && backRight > 0.5);
});

test("a downpour schedules impacts without new nodes and releases its loops when dry", () => {
  const { ctx, sound, weather } = audition(9);
  const quiet = sound.stats.loops;
  const update = (end, rain) => {
    while (ctx.currentTime < end) {
      sound.update({ beds: false, trees: 1, rain, under: "tree" });
      ctx.renderUntil(Math.min(end, ctx.currentTime + 0.05));
    }
  };
  update(1, 9);
  const wet = sound.stats;
  assert.ok(weather.active && wet.loops > quiet);
  update(3, 9);
  assert.equal(sound.stats.created, wet.created);
  update(9, 0);
  assert.equal(weather.active, false);
  assert.equal(sound.stats.loops, quiet);
});
