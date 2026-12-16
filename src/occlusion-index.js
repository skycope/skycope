// Preserve the bake's 6 m ownership and summation order. Subdivide each cell
// and scatter each occluder only to bins inside its 2r support. A query now
// does one lookup and visits a short, ordered list instead of nine full cells.
export function occlusionField(occluders, divisions = 4) {
  const coarse = new Map();
  for (const o of occluders) {
    const key = Math.floor(o.x / 6) * 4096 + Math.floor(o.z / 6);
    if (!coarse.has(key)) coarse.set(key, []);
    coarse.get(key).push(o);
  }
  const tile = 6 / divisions;
  const grid = new Map();
  for (const key of [...coarse.keys()].sort((a,b) => a - b)) {
    for (const o of coarse.get(key)) {
      const i = Math.floor(o.x / 6), j = Math.floor(o.z / 6);
      // Clip large radii to the old 3x3 reach to keep the image identical.
      const x0 = Math.max((i-1)*divisions, Math.floor((o.x-2*o.r)/tile));
      const x1 = Math.min((i+2)*divisions-1, Math.floor((o.x+2*o.r)/tile));
      const z0 = Math.max((j-1)*divisions, Math.floor((o.z-2*o.r)/tile));
      const z1 = Math.min((j+2)*divisions-1, Math.floor((o.z+2*o.r)/tile));
      for (let x=x0; x<=x1; x++) for (let z=z0; z<=z1; z++) {
        const cell = x * 4096 + z;
        const list = grid.get(cell);
        if (list) list.push(o);
        else grid.set(cell, [o]);
      }
    }
  }
  const sample = (x,z,skipRocks,skipFeet) => {
    const list = grid.get(Math.floor(x/tile)*4096 + Math.floor(z/tile));
    if (!list) return 1;
    let visible = 1;
    for (let i=0; i<list.length; i++) {
      const o = list[i];
      if ((skipRocks && o.rock) || (skipFeet && o.foot)) continue;
      const d2 = (x - o.x) ** 2 + (z - o.z) ** 2;
      if (d2 > o.r * o.r * 4) continue;
      visible *= 1 - o.k * Math.exp(-d2 / (o.r * o.r));
    }
    return 0.3 + 0.7 * visible;
  };
  return {
    ground: (x,z) => sample(x,z,false,false),
    plants: (x,z) => sample(x,z,true,false),
    wood: (x,z) => sample(x,z,true,true),
  };
}
