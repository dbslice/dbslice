// Check cut interpolation independently of the viewer and its render scheduler.

import assert from "node:assert/strict";
import test from "node:test";
import { lineSeriesFromDerivedData } from "../../src/filters/lineSeriesFromDerivedData.js";
import { getLine, indexCutSurface, makeQuadTree } from "../../src/plot/cutQuadTrees.js";

function intersect(surface, cut, positions) {
  const tree = makeQuadTree(surface.indices, surface.zp);
  return getLine(surface, tree, cut, positions);
}

test("mesh cut coordinates retain the viewer's axis and angle conventions", () => {
  const surface = {
    vertices: [2, 3, 4, 2, -3, 4, 2, 3, -4],
    nVerts: 3,
    indices: [0, 1, 2],
    values: [1, 2, 3],
  };
  const y = [3, -3, 3];
  const z = [4, 4, -4];
  const radius = [5, 5, 5];
  const fromY = z.map((height, i) => Math.atan2(height, y[i]));
  const fromZ = y.map((width, i) => Math.atan2(width, z[i]));
  for (const [type, cut, distance] of [
    ["x", y, z],
    ["y", z, y],
    ["r", radius, fromZ],
    ["theta", fromY, radius],
  ]) {
    const { zp, sdist } = indexCutSurface(surface, type);
    assert.deepEqual(zp, Float32Array.from(cut));
    assert.deepEqual(sdist, Float32Array.from(distance));
  }
});

test("a Y = 0 cut appends XYZ endpoints and retains the distance–value profile", () => {
  const profile = {
    indices: [0, 1, 2],
    zp: [-1, 1, 1],
    sdist: [0, 0, 2],
    values: [0, 1, 2],
  };
  const expected = [[[0, 0.5], [1, 1]]];
  assert.deepEqual(intersect(profile, 0), expected);

  const surface = { ...profile, vertices: [2, -1, 0, 2, 1, 0, 2, 1, 2] };
  const positions = [9, 8, 7, 6, 5, 4];
  assert.deepEqual(intersect(surface, 0, positions), expected);
  assert.deepEqual(positions, [9, 8, 7, 6, 5, 4, 2, 0, 0, 2, 0, 1]);
});

test("a radial cut interpolates the supplied angle and XYZ with the same weights", () => {
  const surface = {
    indices: [0, 1, 2],
    zp: [1, 3, 3],
    sdist: [0, Math.PI / 2, -Math.PI / 2],
    values: [2, 6, 8],
    vertices: [3, 0, 1, 5, 3, 0, 1, -3, 0],
  };
  const positions = [];
  const data = intersect(surface, 2, positions);
  assert.deepEqual(data, [[[Math.PI / 4, 4], [-Math.PI / 4, 5]]]);
  assert.deepEqual(positions, [4, 1.5, 0.5, 2, -1.5, 0.5]);
});

test("an exact vertex and the opposite crossing form one segment, a touch forms none", () => {
  const surface = {
    indices: [0, 1, 2],
    zp: [0, -1, 3],
    sdist: [1, 4, 8],
    values: [5, 0, 8],
    vertices: [3, 0, 1, 2, -1, 4, 6, 3, 8],
  };
  const positions = [];
  assert.deepEqual(intersect(surface, 0, positions), [[[1, 5], [5, 2]]]);
  assert.deepEqual(positions, [3, 0, 1, 3, 0, 5]);

  for (const cut of [-2, -1, 3, 4, null, NaN, Infinity]) {
    assert.deepEqual(intersect(surface, cut, positions), []);
  }
  assert.deepEqual(intersect({ ...surface, zp: [0, 0, 0] }, 0, positions), []);
  assert.equal(positions.length, 6);
});

test("a shared on-plane edge appears once per surface, including at a boundary", () => {
  const surface = {
    indices: [0, 1, 2, 2, 1, 3],
    zp: [-1, 0, 0, 1],
    sdist: [1, 0, 2, 1],
    values: [2, 3, 5, 7],
    vertices: [2, -1, 1, 2, 0, 0, 2, 0, 2, 2, 1, 1],
  };
  const positions = [];
  for (const indices of [surface.indices, [0, 1, 2], [2, 1, 3]]) {
    const profile = intersect({ ...surface, indices }, 0, positions);
    assert.equal(profile.length, 1);
    const points = profile[0].sort((a, b) => a[0] - b[0]);
    assert.deepEqual(points, [[0, 3], [2, 5]]);
  }
  assert.equal(positions.length, 18);
  assert.ok(positions.every(Number.isFinite));
});

test("oppositely wound edges give identical shared points when joining profiles", () => {
  const surface = {
    indices: [0, 1, 2, 2, 1, 3],
    zp: [0, 0, 1, 1],
    sdist: [1, 0, 1, 0],
    values: [2, 0, 2, 0],
    vertices: [5, 0, 1, 5, 0, 0, 5, 1, 1, 5, 1, 0],
  };
  const positions = [];
  const data = intersect(surface, 0.1, positions);
  assert.equal(data.length, 2);
  const distances = data.flat().map(([distance]) => distance);
  assert.deepEqual(positions, distances.flatMap((distance) => [5, 0.1, distance]));

  const { series } = lineSeriesFromDerivedData([{ itemId: "a", data }], null, {
    joinSegments: true,
  });
  assert.deepEqual(series[0].data, [{ x: 0, y: 0 }, { x: 0.1, y: 0.2 }, { x: 1, y: 2 }]);
});

test("invalid or collapsed intersections leave both outputs empty", () => {
  const surface = {
    indices: [0, 1, 2],
    zp: [-1, 1, 1],
    sdist: [0, 0, 2],
    values: [1, 2, 3],
    vertices: [0, -1, 0, 0, 1, 0, 0, 1, 2],
  };
  const positions = [];
  for (const change of [
    { indices: [0, 1, 1] },
    { vertices: [0, -1, 0, 0, 1, 0, 0, 1, 0] },
    { values: [1, NaN, 3] },
    { zp: [-1, Infinity, 1] },
  ]) {
    const invalid = { ...surface, ...change };
    assert.deepEqual(intersect(invalid, 0, positions), []);
    assert.deepEqual(intersect(invalid, 0), []);
  }
  assert.deepEqual(positions, []);
});
