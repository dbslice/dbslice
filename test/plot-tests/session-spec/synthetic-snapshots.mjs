// Make a small, visibly changing GLB series from the four dashboard tetrahedra.
//
// syntheticSnapshots returns a source declaration and the corresponding file bytes
// for browser tests and the offline demo. These deformations are synthetic.

import { readFileSync } from "node:fs";

function vertexOffsets(model) {
  const jsonEnd = 20 + model.readUInt32LE(12);
  const gltf = JSON.parse(model.toString("utf8", 20, jsonEnd));
  const index = gltf.meshes[0].primitives[0].attributes.POSITION;
  const positions = gltf.accessors[index];
  if (positions.type !== "VEC3" || positions.componentType !== 5126 || positions.count !== 4) {
    throw new Error("Expected a tetrahedron with four float32 positions.");
  }

  // The eight-byte BIN chunk header immediately follows the JSON chunk.
  const view = gltf.bufferViews[positions.bufferView];
  const start = jsonEnd + 8 + (view.byteOffset ?? 0) + (positions.byteOffset ?? 0);
  const stride = view.byteStride ?? 3 * Float32Array.BYTES_PER_ELEMENT;
  return { rightY: start + stride + Float32Array.BYTES_PER_ELEMENT, topX: start + 2 * stride };
}

export function syntheticSnapshots() {
  const source = {
    id: "snapshots",
    title: "Synthetic snapshots",
    type: "gltf",
    urlTemplate: "./items/${itemId}/${time}_${station}.glb",
    dimensions: {
      time: { min: 0, max: 1, step: 0.5 }, // seconds
      station: { min: 0, max: 1, step: 1 }, // metres
    },
  };
  const { time, station } = source.dimensions;
  const assets = {};
  const metadata = new URL("../../metaData.json", import.meta.url);
  const { data } = JSON.parse(readFileSync(metadata, "utf8"));
  for (const { itemId } of data) {
    const model = readFileSync(new URL(`./items/${itemId}/model.glb`, metadata));
    const { rightY, topX } = vertexOffsets(model);
    for (let t = time.min; t <= time.max; t += time.step) {
      for (let s = station.min; s <= station.max; s += station.step) {
        // Move two different corners within the original bounds so the camera stays put.
        const frame = Buffer.alloc(model.length);
        model.copy(frame);
        frame.writeFloatLE(0.8 * (t - 0.5), topX);
        frame.writeFloatLE(0.96 * (s - 0.5), rightY);
        assets[`./items/${itemId}/${t}_${s}.glb`] = frame;
      }
    }
  }
  return { source, assets };
}
