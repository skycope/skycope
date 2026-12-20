// Compute mipmap generators that preserve exact linear-space mean colour
// across every mip level (both sqrt-encoded RGB albedo maps and linear maps),
// for 2D and 3D baked surface textures.

@group(0) @binding(0) var src2d: texture_2d<f32>;
@group(0) @binding(1) var dst2d: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8)
fn cs_mip_2d_sqrt(@builtin(global_invocation_id) gid: vec3u) {
  let dstDims = textureDimensions(dst2d);
  if (gid.x >= dstDims.x || gid.y >= dstDims.y) {
    return;
  }
  let srcDims = vec2i(textureDimensions(src2d, 0));
  let b = vec2i(gid.xy) * 2;
  let p00 = clamp(b, vec2i(0), srcDims - 1);
  let p10 = clamp(b + vec2i(1, 0), vec2i(0), srcDims - 1);
  let p01 = clamp(b + vec2i(0, 1), vec2i(0), srcDims - 1);
  let p11 = clamp(b + vec2i(1, 1), vec2i(0), srcDims - 1);

  let t00 = textureLoad(src2d, p00, 0);
  let t10 = textureLoad(src2d, p10, 0);
  let t01 = textureLoad(src2d, p01, 0);
  let t11 = textureLoad(src2d, p11, 0);

  let avgLin = 0.25 * (t00.rgb * t00.rgb + t10.rgb * t10.rgb + t01.rgb * t01.rgb + t11.rgb * t11.rgb);
  let avgA = 0.25 * (t00.a + t10.a + t01.a + t11.a);
  textureStore(dst2d, vec2i(gid.xy), vec4f(sqrt(max(avgLin, vec3f(0.0))), avgA));
}

@compute @workgroup_size(8, 8)
fn cs_mip_2d_linear(@builtin(global_invocation_id) gid: vec3u) {
  let dstDims = textureDimensions(dst2d);
  if (gid.x >= dstDims.x || gid.y >= dstDims.y) {
    return;
  }
  let srcDims = vec2i(textureDimensions(src2d, 0));
  let b = vec2i(gid.xy) * 2;
  let p00 = clamp(b, vec2i(0), srcDims - 1);
  let p10 = clamp(b + vec2i(1, 0), vec2i(0), srcDims - 1);
  let p01 = clamp(b + vec2i(0, 1), vec2i(0), srcDims - 1);
  let p11 = clamp(b + vec2i(1, 1), vec2i(0), srcDims - 1);

  let avg = 0.25 * (
    textureLoad(src2d, p00, 0) +
    textureLoad(src2d, p10, 0) +
    textureLoad(src2d, p01, 0) +
    textureLoad(src2d, p11, 0)
  );
  textureStore(dst2d, vec2i(gid.xy), avg);
}

@group(0) @binding(2) var src3d: texture_3d<f32>;
@group(0) @binding(3) var dst3d: texture_storage_3d<rgba8unorm, write>;

@compute @workgroup_size(4, 4, 4)
fn cs_mip_3d_sqrt(@builtin(global_invocation_id) gid: vec3u) {
  let dstDims = textureDimensions(dst3d);
  if (gid.x >= dstDims.x || gid.y >= dstDims.y || gid.z >= dstDims.z) {
    return;
  }
  let srcDims = vec3i(textureDimensions(src3d, 0));
  let b = vec3i(gid) * 2;
  var sumLin = vec3f(0.0);
  var sumA = 0.0;
  for (var dz = 0; dz < 2; dz++) {
    for (var dy = 0; dy < 2; dy++) {
      for (var dx = 0; dx < 2; dx++) {
        let p = clamp(b + vec3i(dx, dy, dz), vec3i(0), srcDims - 1);
        let t = textureLoad(src3d, p, 0);
        sumLin += t.rgb * t.rgb;
        sumA += t.a;
      }
    }
  }
  textureStore(dst3d, vec3i(gid), vec4f(sqrt(max(sumLin * 0.125, vec3f(0.0))), sumA * 0.125));
}

@compute @workgroup_size(4, 4, 4)
fn cs_mip_3d_linear(@builtin(global_invocation_id) gid: vec3u) {
  let dstDims = textureDimensions(dst3d);
  if (gid.x >= dstDims.x || gid.y >= dstDims.y || gid.z >= dstDims.z) {
    return;
  }
  let srcDims = vec3i(textureDimensions(src3d, 0));
  let b = vec3i(gid) * 2;
  var sum = vec4f(0.0);
  for (var dz = 0; dz < 2; dz++) {
    for (var dy = 0; dy < 2; dy++) {
      for (var dx = 0; dx < 2; dx++) {
        let p = clamp(b + vec3i(dx, dy, dz), vec3i(0), srcDims - 1);
        sum += textureLoad(src3d, p, 0);
      }
    }
  }
  textureStore(dst3d, vec3i(gid), sum * 0.125);
}
