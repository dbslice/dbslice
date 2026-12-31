// Exercise the document GLB reader independently of WebGL and Three.js.
//
// Each small model starts with one indexed triangle in a single embedded buffer.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MAX_GLB_BYTES, validateGLB } from "../../src/filters/validateGLB.js";

function triangle(change = () => {}) {
  const model = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 42 }],
    bufferViews: [
      { buffer: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, count: 3, componentType: 5126, type: "VEC3" },
      { bufferView: 1, count: 3, componentType: 5123, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  change(model);
  const json = new TextEncoder().encode(JSON.stringify(model));
  const jsonSize = Math.ceil(json.length / 4) * 4;
  const binary = 28 + jsonSize;
  const buffer = new ArrayBuffer(binary + 44);
  new Uint32Array(buffer, 0, 5).set([0x46546c67, 2, buffer.byteLength, jsonSize, 0x4e4f534a]);
  new Uint8Array(buffer, 20, jsonSize).fill(32).set(json);
  new Uint32Array(buffer, binary - 8, 2).set([44, 0x004e4942]);
  new Float32Array(buffer, binary, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  new Uint16Array(buffer, binary + 36, 3).set([0, 1, 2]);
  return buffer;
}

test("portable GLB accepts the stator, indexed triangles and unindexed triangles", () => {
  const stator = readFileSync("test/plot-tests/markdown/assets/run_190.glb");
  const sample = stator.buffer.slice(stator.byteOffset, stator.byteOffset + stator.byteLength);
  const plain = triangle(model => delete model.meshes[0].primitives[0].indices);
  for (const buffer of [sample, triangle(), plain]) {
    assert.equal(validateGLB(buffer), buffer);
  }
});

test("GLB detects corrupt lengths and non-GLB input before reading a mesh", () => {
  assert.throws(() => validateGLB("model.glb"), /binary/);
  assert.throws(() => validateGLB(new ArrayBuffer(MAX_GLB_BYTES + 1)), /8 MiB/);
  for (const offset of [0, 4, 8, 12, 16, 20, -52, -48]) {
    const buffer = triangle();
    const view = new DataView(buffer);
    view.setUint32(offset < 0 ? buffer.byteLength + offset : offset, 0xffffffff, true);
    assert.throws(() => validateGLB(buffer), /Invalid GLB/);
  }
});

test("GLB rejects external and unsupported features before loading", () => {
  for (const change of [
    model => model.buffers[0].uri = "https://example.org/file.bin",
    model => model.images = [{ uri: "file.png" }],
    model => model.materials = [{ normalTexture: { index: 0 } }],
    model => model.nodes[0].extensions = { EXT_mesh_gpu_instancing: {} },
    model => model.meshes[0].primitives[0].targets = [{}],
    model => model.accessors[0].sparse = {},
    model => model.animations = [{}],
    model => model.skins = [{}],
  ]) {
    assert.throws(() => validateGLB(triangle(change)), /Unsupported/);
  }
});

test("GLB checks actual indices, finite coordinates, bounds and scene references", () => {
  const invalidIndex = triangle();
  new DataView(invalidIndex).setUint16(invalidIndex.byteLength - 4, 3, true);
  assert.throws(() => validateGLB(invalidIndex), /triangle index/);
  const invalidPosition = triangle();
  new DataView(invalidPosition).setFloat32(invalidPosition.byteLength - 44, NaN, true);
  assert.throws(() => validateGLB(invalidPosition), /Non-finite/);
  for (const change of [
    model => model.buffers[0].byteLength = 12,
    model => model.bufferViews[0].byteOffset = 500,
    model => model.bufferViews[0].byteStride = 1,
    model => model.accessors[0].count = 1e9,
    model => model.accessors[0].byteOffset = 1,
    model => model.accessors[0].bufferView = 9,
    model => model.meshes[0].primitives[0].indices = 7,
    model => model.meshes[0].primitives[0].attributes.NORMAL = 1,
    model => model.meshes[0].primitives[0].material = 2,
    model => model.nodes[0].mesh = 2,
    model => model.nodes[0].children = [0],
    model => model.nodes[0].scale = [1, 2],
    model => model.scenes[0].nodes = [5],
  ]) {
    assert.throws(() => validateGLB(triangle(change)), /Invalid GLB/);
  }
});

test("GLB limits instanced geometry even when the same bytes are reused", () => {
  const repeated = triangle(model => {
    const mesh = model.meshes[0];
    mesh.primitives = Array(256).fill(mesh.primitives[0]);
    model.nodes = Array(5).fill({ mesh: 0 });
    model.scenes[0].nodes = [0, 1, 2, 3, 4];
  });
  assert.throws(() => validateGLB(repeated), /Too much geometry/);
});
