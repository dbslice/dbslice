// Exercise tile declarations and parsed glTF updates without a DOM or GPU.
//
// A standalone renderer and the board's streaming manager share the same
// ownership rules for each tile, including stale results after a manifest change.

import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import * as THREE from "three";
import * as Tiles from "dbslice/plot/ExtractTilesViewer.js";
import { validatePlot } from "dbslice/plot/validatePlot.js";

test("tile declarations support typed references and dimension-bound cameras", () => {
  const tiles = [
    { tileId: 1, url: "root.glb", children: ["1"], aabbWorld: [[0, 0, 0], [2, 3, 4]] },
    { tileId: "1", url: "child.glb", parent: 1, z: 1, geometricError: 0.5 },
  ];
  const layout = {
    tileOptions: { sseRefine: 15, maxConcurrent: 2, maxActiveTiles: 6 },
    setCameraFromDimensions: {
      position: { r: "radius", thetaX: "angle" },
      target: { z: "height" },
      up: { y: "vertical" },
      fov: "fov",
    },
  };
  for (const data of [{ tiles }, { manifest: { tiles } }, { tiles: [] }]) {
    const inputs = { data, layout, state: {} };
    const before = structuredClone(inputs);
    assert.equal(validatePlot(Tiles, inputs), inputs);
    assert.deepEqual(inputs, before);
  }
});

test("tile validation rejects invalid IDs, references, bounds and loader options", () => {
  const tile = { tileId: "root", url: "root.glb" };
  const check = (tiles, layout) => validatePlot(Tiles, { data: { tiles }, layout });
  const invalid = (overrides, layout = {}) => check([{ ...tile, ...overrides }], layout);
  assert.throws(() => check([tile, tile], {}), /Duplicate tileId/);
  assert.throws(() => invalid({ parent: "unknown" }), /parent/);
  assert.throws(() => invalid({ children: ["root"] }), /children/);
  assert.throws(() => invalid({ children: ["missing"] }), /children/);
  assert.throws(() => invalid({ aabbWorld: [[1, 0, 2], [0, 1, 2]] }), /ordered bounds/);
  assert.throws(() => invalid({ url: " " }), /url/);
  assert.throws(() => invalid({}, { tileOptions: { maxConcurrent: 0 } }), /maxConcurrent/);
  assert.throws(() => invalid({}, {
    setCameraFromDimensions: { position: { thetaX: "first", thetaZ: "second" } },
  }), /position/);
  assert.throws(() => validatePlot(Tiles, { data: { tiles: [], manifest: { tiles: [] } } }));
});

function model(t) {
  const map = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ map });
  const scene = new THREE.Mesh(new THREE.BoxGeometry(), material);
  const releases = [scene.geometry, material, map].map(resource => {
    const listener = t.mock.fn();
    resource.addEventListener("dispose", listener);
    return listener.mock;
  });
  return { scene, map, disposals: () => releases.map(mock => mock.callCount()) };
}

test("standalone tile updates retain peers and release only the replaced resources", t => {
  const scene = new THREE.Scene();
  const light = new THREE.AmbientLight();
  scene.add(light);
  const renderer = new Tiles.Renderer({ scene });
  const first = model(t);
  const peer = model(t);
  renderer.update({ tileId: 0, gltf: first });
  renderer.update({ tileId: "0", gltf: peer });
  const shaded = first.scene.material;
  renderer.update({ tileId: 0, gltf: first });
  assert.equal(first.scene.material, shaded);
  assert.equal(shaded.isMeshPhongMaterial, true);
  assert.equal(shaded.map, first.map);
  assert.equal(first.scene.userData.tileId, 0);
  assert.deepEqual(scene.children, [light, first.scene, peer.scene]);

  const next = model(t);
  renderer.update({ tileId: 0, gltf: next });
  assert.deepEqual(first.disposals(), [1, 1, 1]);
  assert.deepEqual(peer.disposals(), [0, 0, 0]);
  renderer.update({ tileId: 0, gltf: null });
  assert.deepEqual(next.disposals(), [1, 1, 1]);
  assert.deepEqual(scene.children, [light, peer.scene]);
  renderer.destroy();
  renderer.destroy();
  assert.deepEqual(peer.disposals(), [1, 1, 1]);
  assert.deepEqual(scene.children, [light]);
});

test("the component resolves manifest paths in its mount and releases late tile assets", async t => {
  const viewer = new Tiles.Component({ data: { tiles: [] } });
  viewer.boardId = "board";
  viewer.sharedStateByAncestorId = {
    board: { ownerDocument: { baseURI: "https://other.test/study/" } },
  };
  const scene = new THREE.Scene();
  viewer.scene = scene;
  viewer.camera = new THREE.PerspectiveCamera();
  viewer.renderer = {};
  viewer.updateContent();

  const manager = viewer.tileManager;
  assert.ok(manager.tileRenderer instanceof Tiles.Renderer);
  let complete;
  const load = t.mock.method(manager.loader, "loadAsync", () => new Promise(resolve => {
    complete = resolve;
  }));
  viewer.requestState.lastUrl = "manifest/step/tiles.json";
  viewer.data = { tiles: [{ tileId: 1, url: "one.glb" }] };
  viewer.updateContent();
  assert.equal(load.mock.calls[0].arguments[0], "https://other.test/study/tiles/step/one.glb");

  const late = model(t);
  viewer.remove();
  complete(late);
  await settle();
  assert.deepEqual(late.disposals(), [1, 1, 1]);
  assert.equal(manager.tiles.size, 0);
  assert.equal(scene.children.length, 0);
});
