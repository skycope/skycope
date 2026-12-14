import { Atmosphere } from "./view.wgsl";
import { cache_geometry, OceanSettings } from "./ocean.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var filtering: sampler;
@group(0) @binding(2) var waves0: texture_2d<f32>;
@group(0) @binding(3) var waves1: texture_2d<f32>;
@group(0) @binding(4) var waves2: texture_2d<f32>;
@group(0) @binding(5) var waves3: texture_2d<f32>;

@fragment
fn fs_main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let settings = OceanSettings(atmosphere.time, atmosphere.scene, atmosphere.wind,
    atmosphere.weather.w, atmosphere.resolution, atmosphere.seed,
    atmosphere.flight.xyz, atmosphere.flight.w, atmosphere.pitch,
    atmosphere.light.rgb, atmosphere.ambient.rgb, atmosphere.swell, atmosphere.light.w, atmosphere.rain,
    atmosphere.ocean.y, atmosphere.ocean.z, atmosphere.ocean.w, atmosphere.pointer,
    // sea-sky-magic: the awakened gifts (view.wgsl).
    atmosphere.magic, atmosphere.waking, atmosphere.wakingLight, atmosphere.lamp, atmosphere.wisp, atmosphere.wispColour,
    // boat: the lantern.
    atmosphere.lantern,
    // waking: the wave.
    atmosphere.wakingWave, atmosphere.wakingTint);
  return cache_geometry(floor(pos.xy),settings,waves0,waves1,waves2,waves3,filtering);
}
