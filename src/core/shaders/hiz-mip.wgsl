// Downsamples Hi-Z mip (k-1) -> mip k with conservative Reverse-Z min reduction
// and exact odd-dimension extra tap so NPOT viewports never over-occlude.
@group(0) @binding(0) var hizSrc: texture_2d<f32>;
@group(0) @binding(1) var hizDst: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8)
fn cs_hiz_mip(@builtin(global_invocation_id) gid: vec3u) {
  let dstDims = textureDimensions(hizDst);
  if (gid.x >= dstDims.x || gid.y >= dstDims.y) {
    return;
  }
  let srcDims = textureDimensions(hizSrc);
  let sx = i32(gid.x * 2u);
  let sy = i32(gid.y * 2u);
  let maxX = i32(srcDims.x) - 1;
  let maxY = i32(srcDims.y) - 1;

  var d = textureLoad(hizSrc, vec2i(min(sx, maxX), min(sy, maxY)), 0).r;
  d = min(d, textureLoad(hizSrc, vec2i(min(sx + 1, maxX), min(sy, maxY)), 0).r);
  d = min(d, textureLoad(hizSrc, vec2i(min(sx, maxX), min(sy + 1, maxY)), 0).r);
  d = min(d, textureLoad(hizSrc, vec2i(min(sx + 1, maxX), min(sy + 1, maxY)), 0).r);

  let oddX = (srcDims.x & 1u) != 0u && srcDims.x > 1u;
  let oddY = (srcDims.y & 1u) != 0u && srcDims.y > 1u;
  if (oddX) {
    let x2 = min(sx + 2, maxX);
    d = min(d, textureLoad(hizSrc, vec2i(x2, min(sy, maxY)), 0).r);
    d = min(d, textureLoad(hizSrc, vec2i(x2, min(sy + 1, maxY)), 0).r);
  }
  if (oddY) {
    let y2 = min(sy + 2, maxY);
    d = min(d, textureLoad(hizSrc, vec2i(min(sx, maxX), y2), 0).r);
    d = min(d, textureLoad(hizSrc, vec2i(min(sx + 1, maxX), y2), 0).r);
  }
  if (oddX && oddY) {
    d = min(d, textureLoad(hizSrc, vec2i(min(sx + 2, maxX), min(sy + 2, maxY)), 0).r);
  }

  textureStore(hizDst, vec2i(gid.xy), vec4f(d, 0.0, 0.0, 0.0));
}
