// Intersect a triangular surface with a constant cut coordinate.
//
// indexCutSurface computes the coordinates that makeQuadTree indexes per triangle.
// getLine interpolates the distance–value profile and the optional 3D segments.

import { quadtree } from "d3v7";

/** Project a surface into cut coordinate (zp) and profile distance (sdist).
 * The historical radial profile measures angle from +Z. A theta cut is
 * specified from +Y. Both angles are in radians. */
export function indexCutSurface({ vertices, indices, values, nVerts }, type) {
  const zp = new Float32Array(nVerts);
  const sdist = new Float32Array(nVerts);
  for (let i = 0; i < nVerts; i++) {
    const y = vertices[i * 3 + 1];
    const z = vertices[i * 3 + 2];
    if (type === "x") {
      zp[i] = y;
      sdist[i] = z;
    } else if (type === "y") {
      zp[i] = z;
      sdist[i] = y;
    } else if (type === "r") {
      zp[i] = Math.sqrt(y ** 2 + z ** 2);
      sdist[i] = Math.atan2(y, z);
    } else if (type === "theta") {
      zp[i] = Math.atan2(z, y);
      sdist[i] = Math.sqrt(y ** 2 + z ** 2);
    } else {
      throw new Error(`Unknown mesh cut type: ${type}`);
    }
  }
  return { vertices, indices, values, zp, sdist, tree: makeQuadTree(indices, zp) };
}

export function makeQuadTree(indices, zp) {
  const triangles = [];
  for (let offset = 0; offset < indices.length; offset += 3) {
    const a = zp[indices[offset]];
    const b = zp[indices[offset + 1]];
    const c = zp[indices[offset + 2]];
    const zpMin = Math.min(a, b, c);
    const zpMax = Math.max(a, b, c);
    if (Number.isFinite(zpMin) && Number.isFinite(zpMax)) {
      triangles.push({ zpMin, zpMax, i: offset / 3 });
    }
  }
  return quadtree()
    .x((triangle) => triangle.zpMin)
    .y((triangle) => triangle.zpMax)
    .addAll(triangles);
}

function findCutTriangles(tree, zpCut) {
  const indices = [];
  tree.visit((node, xMin, yMin, xMax, yMax) => {
    if (xMin > zpCut || yMax < zpCut) {
      return true;
    }
    if (!node.length) {
      // D3 chains triangles with identical ranges in the same leaf.
      for (let leaf = node; leaf; leaf = leaf.next) {
        const { zpMin, zpMax, i } = leaf.data;
        if (zpMin <= zpCut && zpCut <= zpMax) {
          indices.push(i);
        }
      }
    }
    return false;
  });
  return indices;
}

const edges = [[0, 1], [0, 2], [1, 2]];

/**
 * Return pairs of [distance, value] samples. If positions is supplied, append
 * two XYZ triples per segment in the same order. Each surface owns its vertex IDs.
 */
export function getLine(surface, tree, zpCut, positions) {
  if (!Number.isFinite(zpCut)) {
    return [];
  }
  const { indices, zp, sdist, values, vertices } = surface;
  if (positions && !vertices) {
    throw new TypeError("World-space cut positions require surface vertices.");
  }
  const segments = [];
  const sharedEdges = new Set();

  for (const triangle of findCutTriangles(tree, zpCut)) {
    const offset = triangle * 3;
    const ids = [indices[offset], indices[offset + 1], indices[offset + 2]];
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[2] === ids[0]) {
      continue;
    }
    const onCut = ids.filter((id) => zp[id] === zpCut);

    // A coplanar face has no unique intersection line. An edge lying in
    // the cut belongs to both adjacent triangles, so emit it only once.
    if (onCut.length === 3) {
      continue;
    }
    if (onCut.length === 2) {
      const key = `${Math.min(...onCut)}:${Math.max(...onCut)}`;
      if (sharedEdges.has(key)) {
        continue;
      }
      sharedEdges.add(key);
    }

    // Exact vertex hits are counted once. Interpolate only strict crossings,
    // always in increasing zp so opposite windings yield identical samples.
    const hits = onCut.map((id) => [id, id, 0]);
    for (const [i, j] of edges) {
      let a = ids[i];
      let b = ids[j];
      if (zp[a] > zp[b]) {
        [a, b] = [b, a];
      }
      if (zp[a] < zpCut && zpCut < zp[b]) {
        const fraction = (zpCut - zp[a]) / (zp[b] - zp[a]);
        hits.push([a, b, fraction]);
      }
    }
    if (hits.length !== 2) {
      continue;
    }

    const profile = [];
    const xyz = [];
    for (const [a, b, fraction] of hits) {
      const weight = 1 - fraction;
      const distance = weight * sdist[a] + fraction * sdist[b];
      const value = weight * values[a] + fraction * values[b];
      profile.push([distance, value]);
      if (vertices) {
        for (let k = 0; k < 3; k++) {
          xyz.push(weight * vertices[3 * a + k] + fraction * vertices[3 * b + k]);
        }
      }
    }

    if (!profile.every((point) => point.every(Number.isFinite))) {
      continue;
    }
    if (vertices) {
      const samePoint = xyz[0] === xyz[3] && xyz[1] === xyz[4] && xyz[2] === xyz[5];
      if (samePoint || !xyz.every(Number.isFinite)) {
        continue;
      }
      positions?.push(...xyz);
    }
    segments.push(profile);
  }
  return segments;
}
