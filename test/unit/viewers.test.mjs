// Exercise viewer loading with real Three.js scene objects and controlled completions.

import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { BoxGeometry, Mesh, PerspectiveCamera, Scene } from "three";
import { PlotGroup } from "../../build/dbslice.js";

// Use the public plot registry through a controlled group, without mounting a canvas.
function createViewer(type) {
  const layout = { cameraSync: false, tileOptions: { maxConcurrent: 1 } };
  const fetchData = { itemIds: ["a"], urlTemplate: "${itemId}" };
  const group = new PlotGroup({ ctrl: { type, layout, fetchData } });
  const update = {};
  group.sharedState = { state: { boxes: [] }, events: { boxes: { update } } };
  group.refreshItemIds({ itemIds: ["a"] });
  const viewer = update.state.boxesToAdd[0].component;
  viewer.fetchData = null;
  viewer.scene = new Scene();
  viewer.camera = new PerspectiveCamera();
  viewer.renderer = {};
  Object.defineProperty(viewer, "plotAreaWidth", { value: 100 });
  Object.defineProperty(viewer, "plotAreaHeight", { value: 100 });
  return viewer;
}

function controlLoads(owner) {
  const calls = [];
  owner.loader.loadAsync = (url) => new Promise((resolve, reject) => {
    calls.push({ url, resolve, reject });
  });
  return calls;
}

async function createTileViewer() {
  const viewer = createViewer("ExtractTilesViewer");
  viewer.data = { tiles: [] };
  await viewer.updateSceneFromData();
  const manager = viewer.tileManager;
  return { viewer, manager, calls: controlLoads(manager) };
}

function model() {
  const scene = new Mesh(new BoxGeometry());
  const result = { scene, disposed: false };
  scene.geometry.addEventListener("dispose", () => {
    result.disposed = true;
  });
  return result;
}

test("only the latest model survives A → B → A and repeated updates share a load", async () => {
  const viewer = createViewer("GLTFViewer");
  const calls = controlLoads(viewer);
  viewer.data = { url: "a" };
  const first = viewer.updateSceneFromData();
  viewer.data = { url: "b" };
  const second = viewer.updateSceneFromData();
  viewer.data = { url: "a" };
  const latest = viewer.updateSceneFromData();
  const resize = viewer.updateSceneFromData();
  assert.deepEqual(calls.map((call) => call.url), ["a", "b", "a"]);

  const current = model();
  calls[2].resolve(current);
  await Promise.all([latest, resize]);
  const stale = model();
  calls[0].resolve(stale);
  calls[1].reject(new Error("superseded"));
  await Promise.all([first, second]);
  assert.equal(stale.disposed, true);
  assert.equal(viewer.scene.children.length, 1);
  assert.equal(viewer.modelRoot, current.scene);
  viewer.remove();
  assert.equal(current.disposed, true);
});

test("failed models can retry and late results are released after removal", async () => {
  const viewer = createViewer("GLTFViewer");
  const calls = controlLoads(viewer);
  viewer.data = { url: "model" };
  const failed = viewer.updateSceneFromData();
  calls[0].reject(new Error("404"));
  await assert.rejects(failed, /404/);
  const retry = viewer.updateSceneFromData();
  const late = model();
  viewer.remove();
  calls[1].resolve(late);
  await retry;
  assert.equal(late.disposed, true);
  assert.equal(viewer.modelRoot, null);
});

test("old tiles cannot replace a newer manifest or outlive the viewer", async (t) => {
  globalThis.window = { location: new URL("https://example.test/") };
  t.after(() => {
    delete globalThis.window;
  });
  const { viewer, manager, calls } = await createTileViewer();
  viewer.data = { tiles: [{ tileId: "root", url: "root.glb" }] };
  for (const step of ["old", "new"]) {
    viewer.requestState = { lastUrl: `/manifest/${step}/tiles.json` };
    viewer.newData = true;
    await viewer.updateSceneFromData();
  }
  assert.equal(calls[1].url, "https://example.test/tiles/new/root.glb");
  const stale = model();
  calls[0].resolve(stale);
  await settle();
  assert.equal(stale.disposed, true);
  assert.equal(manager.inflight, 1);
  viewer.remove();
  const late = model();
  calls[1].resolve(late);
  await settle();
  assert.equal(late.disposed, true);
  assert.equal(manager.tiles.size, 0);
  assert.equal(manager.inflight, 0);
});

test("a failed tile leaves room for its peers and retries on the next update", async (t) => {
  const { viewer, manager, calls } = await createTileViewer();
  const errors = t.mock.method(console, "error", () => {});
  viewer.data = { tiles: ["a", "b"].map((tileId) => ({ tileId, url: tileId })) };
  viewer.newData = true;
  await viewer.updateSceneFromData();
  calls[0].reject(new Error("404"));
  await settle();
  assert.notEqual(calls[1].url, calls[0].url);
  calls[1].resolve(model());
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(errors.mock.callCount(), 1);
  await viewer.updateSceneFromData();
  assert.equal(calls[2].url, calls[0].url);
  calls[2].resolve(model());
  await settle();
  assert.equal(manager.tiles.size, 2);
  viewer.remove();
  assert.equal(manager.tiles.size, 0);
});
