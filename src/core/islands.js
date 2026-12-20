// The distant archipelago in the core: the live game's island mesh
// (src/archipelago.js createArchipelago) packed once in coast metres and
// drawn forward after the land's shading, into hdr, motion and depth
// (shaders/islands.wgsl). Nothing casts on it and it casts on nothing; it
// is not in the visibility buffer.

import { createArchipelago } from "../archipelago.js";

const U = typeof GPUBufferUsage !== "undefined" ? GPUBufferUsage : { VERTEX: 32, INDEX: 16, UNIFORM: 64, COPY_DST: 8 };

// Interleaved pos (3), normal (3), island (3) floats, coast space.
export function packIslands(seed) {
  const { geometry, uniforms } = createArchipelago(seed);
  const pos = geometry.attributes.position.array;
  const nrm = geometry.attributes.normal.array;
  const info = geometry.attributes.island.array;
  const count = pos.length / 3;
  const vertices = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    // Three's world z is the coast's mirrored.
    vertices.set([pos[i * 3], pos[i * 3 + 1], -pos[i * 3 + 2], nrm[i * 3], nrm[i * 3 + 1], -nrm[i * 3 + 2], info[i * 3], info[i * 3 + 1], info[i * 3 + 2]], i * 9);
  }
  const indices = Uint32Array.from(geometry.index.array);
  const islands = Float32Array.from(uniforms.islands.value);
  geometry.dispose();
  return { vertices, indices, islands };
}

// Clear maritime air (~50 km), closed in by cloud and rain (landscape.js).
export function islandExtinction(cover = 0, rain = 0) {
  const s = Math.min(1, Math.max(0, (cover - 0.4) / 0.6));
  const thick = 1 + 3 * s * s * (3 - 2 * s) + Math.min(rain, 8) * 1.2;
  return [5e-5 * thick, 6e-5 * thick, 8e-5 * thick];
}

export function createIslandsPass(device, packed, shaders, { frameUniformBuf }) {
  const vertexBuf = device.createBuffer({ label: "core-islands-vertices", size: packed.vertices.byteLength, usage: U.VERTEX | U.COPY_DST });
  device.queue.writeBuffer(vertexBuf, 0, packed.vertices);
  const indexBuf = device.createBuffer({ label: "core-islands-indices", size: packed.indices.byteLength, usage: U.INDEX | U.COPY_DST });
  device.queue.writeBuffer(indexBuf, 0, packed.indices);
  const uniformBuf = device.createBuffer({ label: "core-islands-uniforms", size: 96, usage: U.UNIFORM | U.COPY_DST });
  const uniformData = new Float32Array(24);
  uniformData.set(packed.islands.subarray(0, 20), 0);

  const module = device.createShaderModule({ label: "core-islands", code: shaders.islands });
  const pipeline = device.createRenderPipeline({
    label: "core-islands",
    layout: "auto",
    vertex: {
      module, entryPoint: "vs_islands",
      buffers: [{
        arrayStride: 36,
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x3" },
          { shaderLocation: 1, offset: 12, format: "float32x3" },
          { shaderLocation: 2, offset: 24, format: "float32x3" },
        ],
      }],
    },
    fragment: { module, entryPoint: "fs_islands", targets: [{ format: "rgba16float" }, { format: "rgba16float" }] },
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniformBuf } },
      { binding: 1, resource: { buffer: uniformBuf } },
    ],
  });
  const count = packed.indices.length;

  return {
    memEntries: [
      { name: "islandVertices", kind: "buffer", bytes: packed.vertices.byteLength, scope: "static", desc: `${packed.vertices.length / 9} far-island vertices` },
      { name: "islandIndices", kind: "buffer", bytes: packed.indices.byteLength, scope: "static", desc: `${count / 3} far-island triangles` },
    ],
    // pixelAngle: radians per drawn pixel.
    update({ cover = 0, rain = 0, pixelAngle = 0.001 } = {}) {
      uniformData.set(islandExtinction(cover, rain), 20);
      uniformData[23] = pixelAngle;
      device.queue.writeBuffer(uniformBuf, 0, uniformData);
    },
    draw(encoder, { hdrView, motionView, depthView, timestampWrites }) {
      const pass = encoder.beginRenderPass({
        label: "core-islands",
        colorAttachments: [
          { view: hdrView, loadOp: "load", storeOp: "store" },
          { view: motionView, loadOp: "load", storeOp: "store" },
        ],
        depthStencilAttachment: { view: depthView, depthLoadOp: "load", depthStoreOp: "store" },
        ...(timestampWrites ? { timestampWrites } : {}),
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.setVertexBuffer(0, vertexBuf);
      pass.setIndexBuffer(indexBuf, "uint32");
      pass.drawIndexed(count);
      pass.end();
    },
    dispose() { vertexBuf.destroy(); indexBuf.destroy(); uniformBuf.destroy(); },
  };
}
