// The landmarks' static triangle list (src/core/props.js): 24 B a vertex.
// Pure module: no @group/@binding declarations.

export const PROP_VIS_TAG: u32 = 0xE0000000u;
export const PROP_TRI_MASK: u32 = 0x1FFFFFFFu;

export struct PropVertex {
  px: f32,
  py: f32,
  pz: f32,
  normOct: u32,
  colour: u32, // rgb: sqrt linear albedo, a: material id (props.js PROP_MATERIALS)
  extra: u32,  // x: rust weep, y: canopy shade, z: height above ground / 4 m
}

export fn prop_pos(v: PropVertex) -> vec3f {
  return vec3f(v.px, v.py, v.pz);
}
