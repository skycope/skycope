// The hull's waterline in the land layer's shader. The sea is drawn behind
// the land canvas, so the hull under water must be a hole in it; filmed from
// low abeam (scripts/boat-film.mjs view=low) the old cut (discard the outer
// skin, keep the inside by a ray test) showed the far side's ribs as a pale
// band under the paint. These checks hold the shader to the rule that fixed
// it; the picture itself is only judged in a browser.
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createForest } from "../src/forest.js";
import { createPlaces } from "../src/places.js";
import { createBoat } from "../src/boat.js";

function hullFragment() {
  const land = new THREE.Group();
  createForest(land, 1847);
  const places = createPlaces(land, 1847, { shared: land.userData.forestShared });
  const landmark = places.layout.find((p) => p.id === "boat");
  const boat = createBoat(land, { shared: land.userData.forestShared, landmark, hull: places.boatHull, seed: 1847 });
  const hull = boat.group.children.find((c) => c.isMesh);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  hull.material.onBeforeCompile(shader, { capabilities: { isWebGL2: true } });
  return shader.fragmentShader;
}

test("under water the outer skin is a hole that keeps its depth, and the inside is never cut", () => {
  const f = hullFragment();
  const cut = f.indexOf("float boatAbove");
  assert.ok(cut > 0, "the hull knows the sea under it");
  // The hole is declared from the outer skin only…
  assert.match(f, /bool boatHole = boatAbove < 0\.0 && vSkin > 0\.5;/);
  // …written last, as nothing (the sea's canvas shows), with its depth…
  const end = f.lastIndexOf("gl_FragColor = vec4( 0.0 )");
  assert.ok(end > f.indexOf("#include <dithering_fragment>"), "the hole is the last word on the pixel");
  assert.match(f.slice(end - 40, end), /if \( boatHole \)/);
  // …and nothing after the sea is known discards: a discarded skin lets the
  // far side of the hull show through the gap.
  assert.ok(!f.slice(cut, f.indexOf("bool boatHole") + 60).includes("discard"), "no discard at the waterline");
  assert.ok(!f.includes("boatSeenFromAbove"), "the inside needs no ray test");
});
