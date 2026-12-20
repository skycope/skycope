// Shared wave-hit registry on the scene's single wave clock: one place for
// spray, surface foam and (when sound returns) audio cues to read every wave
// impact (place, time, strength, direction, kind) without double-triggering.
//
// Zero per-frame allocation: all entries live in a fixed ring buffer of
// pre-allocated records. Deduplicates deterministic re-evaluations (e.g.
// spray.js recomputing a rock's current wave hit each frame) by stable key.

export const WAVE_HIT_KINDS = Object.freeze([
  "rock-swell",
  "rock-slap",
  "cat-wave",
  "cat-splash",
  "boat-slap",
  "boat-surf",
]);

// Map a shared wave-hit record to the audio cue descriptor expected by
// src/sound/world.js and src/sound/foley.js when sound is reconnected.
export function waveHitToSoundCue(hit) {
  if (!hit || !(hit.strength > 0)) return null;
  const at = { x: hit.x, y: hit.y, z: hit.z };
  switch (hit.kind) {
    case "boat-slap":
      return { cue: "hull-slap", at, gain: Math.min(1, hit.strength), time: hit.time };
    case "boat-surf":
      return { cue: "splash-big", at, size: 0.45, gain: Math.min(1, hit.strength * 0.7), time: hit.time };
    case "rock-swell":
      return { cue: "splash-big", at, size: Math.min(1.1, 0.35 + hit.radius * 0.35), gain: Math.min(1, hit.strength * 0.85), time: hit.time };
    case "rock-slap":
      return { cue: "splash-big", at, size: 0.22, gain: Math.min(0.6, hit.strength * 0.5), time: hit.time };
    case "cat-wave":
    case "cat-splash":
      return { cue: "foley-splash", at, strength: Math.min(1.5, hit.strength), time: hit.time };
    default:
      return null;
  }
}

export function createWaveHits({ capacity = 64, maxAge = 4.0 } = {}) {
  const slots = Array.from({ length: capacity }, () => ({
    id: 0,
    kind: "",
    x: 0,
    y: 0,
    z: 0,
    time: -Infinity,
    strength: 0,
    dx: 0,
    dz: 0,
    radius: 0,
    sourceId: 0,
    key: "",
  }));
  const seenKeys = new Map(); // key -> hit time
  const activeBuf = [];
  const consumeBuf = [];
  let nextId = 1;
  let head = 0;
  let count = 0;
  let lastNow = -Infinity;
  let enabled = true;

  function clear() {
    for (let i = 0; i < capacity; i++) {
      slots[i].id = 0;
      slots[i].strength = 0;
      slots[i].time = -Infinity;
      slots[i].key = "";
    }
    seenKeys.clear();
    activeBuf.length = 0;
    consumeBuf.length = 0;
    head = 0;
    count = 0;
    lastNow = -Infinity;
  }

  function prune(now) {
    if (!Number.isFinite(now)) return;
    if (lastNow > -Infinity && now < lastNow - 0.05) {
      clear();
      lastNow = now;
      return;
    }
    lastNow = now;
    const expire = now - maxAge;
    for (let i = 0; i < count; i++) {
      const s = slots[i];
      if (s.strength > 0 && (s.time < expire || s.time > now + 0.05)) {
        s.strength = 0;
      }
    }
    if (seenKeys.size > capacity * 2) {
      const keyExpire = now - maxAge * 2;
      for (const [k, t] of seenKeys) {
        if (t < keyExpire || t > now + 0.05) seenKeys.delete(k);
      }
    }
  }

  // Record a wave hit. Returns the stored record, or null if disabled,
  // zero-strength, non-finite, or already recorded under the same key.
  function record(hit) {
    if (!enabled || !hit) return null;
    const { kind, x, y = 0, z, time, strength, dx = 0, dz = 0, radius = 0.2, sourceId = 0, key = null } = hit;
    if (!kind || !(strength > 0.005)) return null;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(time) || !Number.isFinite(strength)) return null;
    if (key != null && seenKeys.has(key)) return null;
    const slot = slots[head];
    slot.id = nextId++;
    slot.kind = kind;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.time = time;
    slot.strength = Math.min(2.0, strength);
    slot.dx = Number.isFinite(dx) ? dx : 0;
    slot.dz = Number.isFinite(dz) ? dz : 0;
    slot.radius = Number.isFinite(radius) ? radius : 0.2;
    slot.sourceId = sourceId;
    slot.key = key ?? "";
    if (key != null) seenKeys.set(key, time);
    head = (head + 1) % capacity;
    if (count < capacity) count++;
    return slot;
  }

  // Populate `out` with all live hits at wave-clock time `now`, ordered oldest -> newest.
  function active(now, out = activeBuf) {
    out.length = 0;
    for (let i = 0; i < count; i++) {
      const s = slots[i];
      if (s.strength > 0 && s.time <= now + 0.05 && now - s.time <= maxAge) out.push(s);
    }
    if (out.length > 1) out.sort((a, b) => a.id - b.id);
    return out;
  }

  function forEachActive(now, fn) {
    for (let i = 0; i < count; i++) {
      const s = slots[i];
      if (s.strength > 0 && s.time <= now + 0.05 && now - s.time <= maxAge) fn(s);
    }
  }

  // Return newly recorded live hits with id > lastId, ascending by id (for sound / event consumers).
  function consumeSince(lastId = 0, out = consumeBuf) {
    out.length = 0;
    let maxId = lastId;
    for (let i = 0; i < count; i++) {
      const s = slots[i];
      if (s.strength > 0 && s.id > lastId) {
        out.push(s);
        if (s.id > maxId) maxId = s.id;
      }
    }
    if (out.length > 1) out.sort((a, b) => a.id - b.id);
    return { hits: out, lastId: maxId };
  }

  return {
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; if (!enabled) clear(); },
    get latestId() { return nextId - 1; },
    get capacity() { return capacity; },
    get maxAge() { return maxAge; },
    get activeCount() {
      let n = 0;
      for (let i = 0; i < count; i++) if (slots[i].strength > 0) n++;
      return n;
    },
    record,
    prune,
    active,
    forEachActive,
    consumeSince,
    clear,
  };
}
