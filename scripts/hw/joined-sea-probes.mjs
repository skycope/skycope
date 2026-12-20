// Used only by joined-sea-pieces --probes. Uniform branches keep the same
// pipelines and bindings. counts.w is spare in the sea frame.
export function probes(vg, variants) {
  let mode = 0;
  function skip(name) {
    if (!variants[name]) {
      const id = Object.keys(variants).length + 1;
      variants[name] = { on: () => { mode = id; }, off: () => { mode = 0; } };
      variants[name].id = id;
    }
    return '(seaFrame.counts.w == ' + variants[name].id + 'u)';
  }
  const frozen = skip("freezeMesh");
  const transport = (s) => s
    .replace("if (horizon > 0.0 && atmosphere.ocean.z", "if (!" + skip("march") + " && horizon > 0.0 && atmosphere.ocean.z")
    .replace("if (bed_seen >", "if (!" + skip("bed") + " && bed_seen >")
    .replace("if (seen < 1.0)", "if (!" + skip("refSky") + " && seen < 1.0)")
    .replace("if (seen > 0.0)", "if (!" + skip("refSky") + " && seen > 0.0)")
    .replace("if (ld_dim.x", "if (!" + skip("landReads") + " && ld_dim.x");
  const surface = (s, bucket) => s
    .replace(/fn \w+foam_cover(?:_voronoi)?\(q_in: .* -> f32 \{$/gm, "$& if (" + skip("noVoronoi") + ") { return 0.0; }")
    .replace(/fn \w+sea_foam_cover_tex\([^{]+\{/, "$& if (" + skip("noLace") + ") { return 0.0; }")
    .replace("let c = fs_main_joined_inner(in);", `var c = vec4f(0.0);
      if (!${skip("flat")} && !${skip("flat" + bucket)}) { c = fs_main_joined_inner(in); }`)
    .replace("let rel = p - seaFrame.eye_time.xyz;", "if (" + skip("landAlpha") + ") { return vec3f(1.0); } $&")
    .replace(/fn \w+surf_foam\w*\([^)]*\) -> vec3f \{/, "$& if (" + skip("foam") + ") { return vec3f(0.0); }")
    .replace(/fn \w+sea_(?:value_noise|field)\(.* -> f32 \{$/gm, "$& if (" + skip("noise") + ") { return 0.5; }")
    .replace("if (waves_on)", "if (!" + skip("bands") + " && waves_on)")
    .replace(/if \(r([0-3]) > 0.01/g, (_, i) => "if (!" + skip("band" + i) + " && r" + i + " > 0.01")
    .replace(/if \((!\w+SOLO_BOAT && \(in.wake_bits & \w+VF_WAKE_CAT\) != 0u)\) \{ cat = /, "if (!" + skip("catWater") + " && $1) { cat = ")
    .replace("let rocks_on = ", "$&!" + skip("surfaceRocks") + " && ")
    .replace(/if \((\w+sw_on)\(flags, (\w+SW_WAKES)\)\) \{/, "if (!" + skip("contacts") + " && $1(flags, $2)) {")
    .replace("let along_path = ", "$&!" + skip("trail") + " && ")
    .replace("if (hull.pose.w > -50.0 &&", "if (!" + skip("mirror") + " && hull.pose.w > -50.0 &&")
    .replace("let hull_below = ", "$&!" + skip("below") + " && ")
    .replace("if (hull.near > 0.0)", "if (!" + skip("boatWater") + " && hull.near > 0.0)")
    .replace(/(var transmitted = [\s\S]*?)var color = mix\(transmitted, reflection, fresnel \* \(1.0 - kelp \* 0.6\)\);/, 
      'var color = reflection; if (!' + skip("column") + ') { $1color = mix(transmitted, reflection, fresnel * (1.0 - kelp * 0.6)); }');
  return {
    ...vg,
    uniforms(g, init) {
      const u = vg.uniforms(g, init);
      if (init.transport_size) {
        const set = u.set.bind(u);
        u.set = (v) => { v.counts[3] = mode; return set(v); };
      }
      return u;
    },
    draw(g, o) {
      if (o.label === "skycope-sea-transport") o.shader = transport(o.shader);
      const bucket = o.label?.match(/skycope-sea-(?:surface|land-mul)-(\w+)/)?.[1];
      if (bucket) o.shader = surface(o.shader, bucket);
      return vg.draw(g, o);
    },
    compute(g, s, o) {
      if (o?.label === "skycope-sea-displace") s = s
        .replace("let idx = gid.x;", "if (" + frozen + ") { return; } $&")
        .replace("if (gain > 0.001)", "if (!" + skip("modes") + " && gain > 0.001)");
      return vg.compute(g, s, o);
    },
  };
}
