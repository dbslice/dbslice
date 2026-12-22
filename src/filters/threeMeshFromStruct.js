// Convert structured surface grids to a legacy Three.js Geometry.
//
// threeMeshFromStruct centres all surfaces in one bounding box and applies
// the same spatial scale to each axis. Field samples retain their original units.

import * as d3 from "d3v7";
import * as THREE from "three124";

function threeMeshFromStruct(data) {
  const fields = ["x", "y", "z", "v"];
  const minimum = {};
  const maximum = {};

  // The first surface establishes the bounds for each coordinate and the field v.
  for (const field of fields) {
    minimum[field] = d3.min(data.surfaces[0][field]);
  }
  for (const field of fields) {
    maximum[field] = d3.max(data.surfaces[0][field]);
  }

  const surfaceCount = data.surfaces.length;
  for (let s = 1; s < surfaceCount; ++s) {
    for (const field of fields) {
      if (d3.min(data.surfaces[s][field]) < minimum[field]) {
        minimum[field] = d3.min(data.surfaces[s][field]);
      }
    }
    for (const field of fields) {
      if (d3.max(data.surfaces[s][field]) > maximum[field]) {
        maximum[field] = d3.max(data.surfaces[s][field]);
      }
    }
  }

  const xRange = maximum.x - minimum.x;
  const yRange = maximum.y - minimum.y;
  const zRange = maximum.z - minimum.z;

  const xMid = 0.5 * (minimum.x + maximum.x);
  const yMid = 0.5 * (minimum.y + maximum.y);
  const zMid = 0.5 * (minimum.z + maximum.z);

  // Scale the longest axis to unit length. This assumes at least one nonzero span.
  const scale = 1 / d3.max([xRange, yRange, zRange]);

  const geometry = new THREE.Geometry();
  geometry.faceValues = [];
  geometry.vScale = [minimum.v, maximum.v];

  let vertexOffset = 0;
  for (let s = 0; s < surfaceCount; ++s) {
    const x = data.surfaces[s].x;
    const y = data.surfaces[s].y;
    const z = data.surfaces[s].z;
    const v = data.surfaces[s].v;
    const rows = data.surfaces[s].size[0];
    const columns = data.surfaces[s].size[1];
    const vertexCount = columns * rows;

    for (let k = 0; k < vertexCount; ++k) {
      const vertex = new THREE.Vector3(
        (x[k] - xMid) * scale,
        (y[k] - yMid) * scale,
        (z[k] - zMid) * scale
      );
      geometry.vertices.push(vertex);
    }

    // Split each row-major cell along n0–n2. Faces index the combined geometry,
    // while their field samples use the same winding in the local surface array.
    for (let row = 0; row < rows - 1; ++row) {
      for (let col = 0; col < columns - 1; ++col) {
        const n0 = row * columns + col;
        const n1 = n0 + 1;
        const n2 = (row + 1) * columns + col + 1;
        const n3 = n2 - 1;

        const face1 = new THREE.Face3(n0 + vertexOffset, n1 + vertexOffset, n2 + vertexOffset);
        const face2 = new THREE.Face3(n2 + vertexOffset, n3 + vertexOffset, n0 + vertexOffset);
        geometry.faces.push(face1);
        geometry.faces.push(face2);

        const values1 = [v[n0], v[n1], v[n2]];
        const values2 = [v[n2], v[n3], v[n0]];
        geometry.faceValues.push(values1);
        geometry.faceValues.push(values2);
      }
    }
    vertexOffset += vertexCount;
  }

  return geometry;
}

export { threeMeshFromStruct };
