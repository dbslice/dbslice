// Check both TM3 sample conventions through the bundled TriMesh3D reader.
//
// The converter test uses temporary VTK XML files and exercises the same geometry,
// colour coordinates and cut values used by the viewer, without mounting a canvas.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { TriMesh3D } from "../../build/dbslice.js";

function loadMesh(path, vScale = [0, 1]) {
  const data = new Uint8Array(readFileSync(path)).buffer;
  const mesh = new TriMesh3D({ data, layout: { vScale } });
  mesh.getOffsets();
  mesh.prepareColorScale();
  return mesh;
}

test("raw TM3 fields keep their units even when all samples fall inside [0, 1]", () => {
  const mesh = loadMesh("test/data/item_01/f_plane_xmid.tm3", [0.5, 1]);
  const { values, uvs } = mesh.getSurface(0, 0);
  const [min, max] = mesh.offsets[0][0].values[0].range;
  assert.ok(0 < min && min < max && max < 1);
  assert.equal(Math.min(...values), min);
  assert.equal(Math.max(...values), max);
  assert.equal(uvs[0], Math.fround((values[0] - 0.5) / 0.5));
  assert.equal(values.buffer, mesh.data);
});

test("the default mesh cut weights surfaces equally and respects an explicit zero", () => {
  const mesh = new TriMesh3D();
  // The horizontal cut coordinate is world Y. The triangle has mean 2 and the
  // square has mean 8. Pooling their vertices would instead give 38 / 7.
  const triangle = {
    nVerts: 3,
    vertices: Float32Array.of(0, 1, 0, 0, 2, 1, 0, 3, 0),
    indices: Uint32Array.of(0, 1, 2),
  };
  const square = {
    nVerts: 4,
    vertices: Float32Array.of(1, 7, 0, 1, 9, 0, 1, 9, 2, 1, 7, 2),
    indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
  };

  const automatic = { type: "x" };
  const explicit = { type: "x", value: 0 };
  mesh.prepareCut(automatic, [triangle, square]);
  mesh.prepareCut(explicit, [triangle, square]);
  assert.equal(automatic.value, 5);
  assert.equal(explicit.value, 0);
});

test("TM3 rejects omitted initial geometry and incomplete value blocks", () => {
  const mesh = loadMesh("test/data/item_00/f_plane_xmid.tm3");
  const original = mesh.data;
  mesh.data = original.slice(0, -4);
  assert.throws(() => mesh.getOffsets(), /TM3.*incomplete.*values/i);

  // Two file counts, a 96-byte surface name and nVerts precede nTris.
  new DataView(original).setInt32(8 + 96 + 4, 0, true);
  mesh.data = original;
  assert.throws(() => mesh.getOffsets(), /TM3.*geometry.*step 0/i);
});

test("the Python VTK converter round-trips steady and transient surfaces", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "dbslice-tm3-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const args = ["-B", "-W", "error::RuntimeWarning", "test/data/make_tm3_examples.py", directory];
  const result = spawnSync(process.env.PYTHON ?? "python3", args, {
    env: { ...process.env, PYTHONPATH: process.cwd() },
    encoding: "utf8",
  });
  if (result.error?.code === "ENOENT" || result.stderr?.includes("No module named 'numpy'")) {
    t.skip("Python 3 and NumPy are needed for the converter round trip.");
    return;
  }
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);

  const mesh = loadMesh(join(directory, "fixed.tm3"));
  assert.equal(mesh.nSteps, 2);
  assert.equal(mesh.nSurfs, 2);
  // Each of the two triangles occupies 36 vertex bytes and 12 index bytes once.
  // The second step starts after the file header and both complete surface blocks.
  const fullBlock = 136 + 36 + 12 + 104 + 12;
  const reusedBlock = fullBlock - 48;
  assert.equal(mesh.data.byteLength, 8 + 2 * (fullBlock + reusedBlock));
  const view = new DataView(mesh.data);
  const secondStep = 8 + 2 * fullBlock;
  const blocks = [8, 8 + fullBlock, secondStep, secondStep + reusedBlock];
  assert.deepEqual(blocks.map((offset) => view.getInt32(offset + 100, true)), [1, 1, 0, 0]);

  const [first, next] = mesh.offsets;
  assert.deepEqual(first.map((surface) => surface.name), ["left", "right"]);
  for (const i of [0, 1]) {
    assert.equal(next[i].verticesOffset, first[i].verticesOffset);
    assert.equal(next[i].indicesOffset, first[i].indicesOffset);
    assert.notEqual(next[i].values[0].offset, first[i].values[0].offset);
    const surface = mesh.getSurface(1, i);
    assert.equal(surface.nTris, 1);
    assert.deepEqual([...surface.indices], [0, 1, 2]);
    const x = i === 0 ? 2 : 4;
    assert.deepEqual([...surface.vertices], [x, -1, 0, x, 1, 0, x, 1, 2]);
  }

  const fields = mesh.offsets.flat().map((surface) => surface.values[0]);
  assert.deepEqual(fields.map((field) => field.name), ["p", "p", "p", "p"]);
  assert.deepEqual(fields.map((field) => [...field.range]), [
    [10, 30], [40, 40], [12, 12], [30, 70],
  ]);
  const left = mesh.getSurface(0, 0);
  assert.deepEqual([...left.values], [0, 0.5, 1]);
  assert.deepEqual([...left.uvs], [0, 0.5, 0.5, 0.5, 1, 0.5]);
  assert.deepEqual([...mesh.getSurface(0, 1).values], [0, 0, 0]);
  assert.deepEqual([...mesh.getSurface(1, 0).values], [0, 0, 0]);
  assert.deepEqual([...mesh.getSurface(1, 1).values], [1, 0.25, 0]);

  const cut = { type: "x", value: 0 };
  mesh.prepareCut(cut, [left]);
  assert.deepEqual(mesh.getCutLine(cut), [[[0, 0.25], [1, 0.5]]]);
  mesh.prepareCut(cut, [mesh.getSurface(1, 0)]);
  assert.deepEqual(mesh.getCutLine(cut), [[[0, 0], [1, 0]]]);

  const mixed = loadMesh(join(directory, "mixed.tm3"));
  const combined = mixed.getSurface(1, 0);
  assert.deepEqual([...combined.indices], [0, 1, 2, 3, 4, 5]);
  assert.equal(combined.vertices[0], 7);
  assert.equal(combined.vertices[9], 2);
  // Even a declared fixed surface must retain changed coordinates.
  assert.equal(mixed.getSurface(1, 1).vertices[0], 7);
  // The last piece alone cannot mark an entire surface as fixed.
  assert.notEqual(mixed.offsets[0][2].verticesOffset, mixed.offsets[1][2].verticesOffset);

  const steady = loadMesh(join(directory, "steady.tm3"));
  assert.equal(steady.nSteps, 1);
  assert.deepEqual([...steady.offsets[0][0].values[0].range], [0, 1]);
  assert.deepEqual([...steady.getSurface(0, 0).values], [0, 0.5, 1]);

  view.setInt32(secondStep + 96, 4, true);
  assert.throws(() => mesh.getOffsets(), /TM3.*vertex count/i);
});
