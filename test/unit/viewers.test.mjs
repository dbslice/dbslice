// Exercise viewer loading with real Three.js scene objects and controlled completions.

import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { BoxGeometry, Mesh, PerspectiveCamera, Scene } from "three";
import { Plot, PlotGroup } from "../../build/dbslice.js";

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
  Object.defineProperty(viewer, "plotAreaWidth", { value: 100, writable: true });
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
  await viewer.updateContent();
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

test("an empty group source still mounts the viewers specified by ctrl", async () => {
  const group = new PlotGroup({
    fetchData: {},
    ctrl: {
      type: "GLTFViewer",
      fetchData: { itemIds: ["a"], urlTemplate: "${itemId}.gltf", dataMode: "url" },
    },
  });
  const update = {};
  group.sharedState = { state: { boxes: [] }, events: { boxes: { update } } };
  group.createPlotArea = () => {};
  group.updateHeader = () => {};
  group.updatePlotAreaSize = () => {};
  group.setLasts = () => {};
  await group.make();
  const [viewer] = update.state.boxesToAdd;
  assert.equal(viewer.component.fetchData.url, "a.gltf");
  group.remove();
});

for (const type of ["GLTFViewer", "ExtractTilesViewer"]) {
  test(type + " reuses its scene on resize and releases it on empty data", async (t) => {
    const viewer = createViewer(type);
    assert.equal(viewer.make, Plot.prototype.make);
    assert.equal(viewer.update, Plot.prototype.update);

    // Keep the actual binding, update and teardown paths. Only stub the DOM and render pass.
    const markDirty = t.mock.fn();
    const render = { subscribeWithData: t.mock.fn(() => 0), unsubscribeById: t.mock.fn() };
    viewer.boardId = "board";
    viewer.sharedStateByAncestorId = {
      context: { services: { renderer: viewer.renderer } },
      board: { services: { scheduler: { markDirty } }, events: { webgl: { render } } },
    };
    viewer.updateHeader = () => {};
    viewer.createPlotArea = () => {};
    viewer.updatePlotAreaSize = () => {};
    viewer.setLasts = () => {};
    viewer.ensureControls = () => {};

    const tiled = type === "ExtractTilesViewer";
    const empty = tiled ? { tiles: [] } : {};
    viewer.data = empty;
    viewer.make();
    viewer.make();
    await settle();
    assert.equal(markDirty.mock.callCount(), 1);
    assert.equal(render.subscribeWithData.mock.callCount(), 1);

    const resource = model();
    const loader = tiled ? viewer.tileManager.loader : viewer.loader;
    const load = t.mock.method(loader, "loadAsync", async () => resource);
    viewer.data = tiled ? { tiles: [{ tileId: "root", url: "root.glb" }] } : { url: "root.glb" };
    await viewer.update();
    await settle();
    assert.equal(viewer.scene.children[0], resource.scene);

    const beforeResize = markDirty.mock.callCount();
    viewer.plotAreaWidth = 200;
    await viewer.update();
    assert.equal(viewer.camera.aspect, 2);
    assert.equal(load.mock.callCount(), 1);
    assert.equal(markDirty.mock.callCount(), beforeResize + 1);
    assert.equal(resource.disposed, false);

    viewer.data = empty;
    await viewer.update();
    assert.equal(resource.disposed, true);
    assert.equal(viewer.scene.children.length, 0);
    assert.equal(markDirty.mock.callCount(), beforeResize + 2);

    viewer.remove();
    const afterRemoval = markDirty.mock.callCount();
    await viewer.update();
    assert.equal(markDirty.mock.callCount(), afterRemoval);
    assert.equal(render.unsubscribeById.mock.callCount(), 1);
    assert.deepEqual(render.unsubscribeById.mock.calls[0].arguments, [0]);
  });
}

test("only the latest model survives A → B → A and repeated updates share a load", async () => {
  const viewer = createViewer("GLTFViewer");
  const calls = controlLoads(viewer);
  viewer.data = { url: "a" };
  const first = viewer.updateContent();
  viewer.data = { url: "b" };
  const second = viewer.updateContent();
  viewer.data = { url: "a" };
  const latest = viewer.updateContent();
  const resize = viewer.updateContent();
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
  const failed = viewer.updateContent();
  calls[0].reject(new Error("404"));
  await assert.rejects(failed, /404/);
  const retry = viewer.updateContent();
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
    await viewer.updateContent();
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
  await viewer.updateContent();
  calls[0].reject(new Error("404"));
  await settle();
  assert.notEqual(calls[1].url, calls[0].url);
  calls[1].resolve(model());
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(errors.mock.callCount(), 1);
  await viewer.updateContent();
  assert.equal(calls[2].url, calls[0].url);
  calls[2].resolve(model());
  await settle();
  assert.equal(manager.tiles.size, 2);
  viewer.remove();
  assert.equal(manager.tiles.size, 0);
});
