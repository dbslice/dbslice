// Exercise viewer loading with real Three.js scene objects and controlled completions.

import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { BoxGeometry, Mesh, PerspectiveCamera, Scene } from "three";
import { Box, Context, Plot, PlotGroup } from "../../build/dbslice.js";

// Register a real group, intercepting only the DOM update that mounts its children.
function attachGroup(group) {
  const context = new Context();
  const box = new Box({ component: group });
  context.addBoard({ boxes: [box] });
  box.sharedState.events.boxes.update = {};
  return context;
}

function createViewer(type, options = {}) {
  const layout = { cameraSync: false, tileOptions: { maxConcurrent: 1 }, ...options };
  const fetchData = { itemIds: ["a"], urlTemplate: "${itemId}" };
  const group = new PlotGroup({ ctrl: { type, layout, fetchData } });
  const context = attachGroup(group);
  group.refreshItemIds({ itemIds: ["a"] });
  const viewer = group.boxEvents.boxes.update.state.boxesToAdd[0].component;
  context.dispose();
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
  const context = attachGroup(group);
  group.createPlotArea = () => {};
  group.updateHeader = () => {};
  group.updatePlotAreaSize = () => {};
  group.setLasts = () => {};
  await group.make();
  const [viewer] = group.boxEvents.boxes.update.state.boxesToAdd;
  assert.equal(viewer.component.fetchData.url, "a.gltf");
  context.dispose();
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
    viewer.updatePlotAreaSize = () => viewer.resizeCamera();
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

test("empty manifests and a shared camera leave the first local fit available", () => {
  const viewer = createViewer("ExtractTilesViewer", { cameraSync: true });
  const sharedCamera = { position: null };
  viewer.ancestorIds = ["context", "group"];
  viewer.sharedStateByAncestorId = { group: { state: { sharedCamera } } };
  const bounds = { tiles: [{ aabbWorld: [[3, 1, -2], [5, 5, 2]] }] };

  viewer.camera.position.set(7, 8, 9);
  viewer.recenterCamera({ tiles: [] });
  viewer.recenterCamera({ tiles: [{ tileId: "unbounded" }] });
  sharedCamera.position = viewer.camera.position.clone();
  viewer.recenterCamera(bounds);
  assert.deepEqual(viewer.camera.position.toArray(), [7, 8, 9]);

  sharedCamera.position = null;
  viewer.recenterCamera(bounds);
  assert.deepEqual(viewer.camera.position.toArray(), [4, 3, 7.5]);
  viewer.remove();
});

test("tile camera angles use the initial target without controls and fall back to Y up", () => {
  const viewer = createViewer("ExtractTilesViewer", {
    setCameraFromDimensions: { position: { thetaX: "angle", r: "radius" } },
  });
  const angle = { name: "angle", state: { value: 0 } };
  const radius = { name: "radius", state: { value: 9 } };
  viewer.sharedStateByAncestorId = { context: { state: { dimensions: [angle, radius] } } };
  viewer.recenterCamera({ tiles: [{ aabbWorld: [[3, 1, -2], [5, 5, 2]] }] });

  // Zero radians is a valid angle. Without a live angle, restore the default up vector.
  viewer.applyCameraDimensions();
  assert.deepEqual(viewer.camera.position.toArray(), [4, 9, 0]);
  assert.deepEqual(viewer.camera.up.toArray(), [0, 0, -1]);
  angle.state.value = null;
  viewer.applyCameraDimensions();
  assert.deepEqual(viewer.camera.up.toArray(), [0, 1, 0]);

  viewer.cameraDimConfig.position = { thetaZ: "angle", r: "radius", z: "height" };
  angle.state.value = 0;
  viewer.camera.position.z = 7.5;
  viewer.applyCameraDimensions();
  assert.equal(viewer.camera.up.y, -1);

  // The target is five units from Z. This view is nearly parallel to the axis.
  radius.state.value = 5.000001;
  viewer.applyCameraDimensions();
  assert.deepEqual(viewer.camera.up.toArray(), [0, 1, 0]);
  assert.deepEqual(viewer.initialTarget.toArray(), [4, 3, 0]);

  viewer.cameraDimConfig.up = { x: "angle", y: "angle", z: "vertical" };
  viewer.sharedStateByAncestorId.context.state.dimensions.push({
    name: "vertical", state: { value: 1 },
  });
  viewer.applyCameraDimensions();
  assert.deepEqual(viewer.camera.up.toArray(), [0, 0, 1]);
  viewer.remove();
});

test("each camera dimension change selects tiles and schedules one redraw", async (t) => {
  const viewer = createViewer("ExtractTilesViewer", {
    setCameraFromDimensions: { zoom: "scale", fov: "angle", position: { x: "offset" } },
  });
  const context = Object.create(Context.prototype);
  context.sharedState = { state: { dimensions: [] }, services: { renderer: viewer.renderer } };
  for (const name of ["scale", "angle", "offset"]) {
    context.createDimension({ name, value: null });
  }

  // Use real OrbitControls so the test distinguishes projection and pose changes.
  const area = new EventTarget();
  area.style = {};
  area.getRootNode = () => area;
  Object.defineProperty(viewer, "plotAreaSel", { value: { node: () => area } });
  viewer.camera.position.z = 2;
  const markDirty = t.mock.fn();
  viewer.boardId = "board";
  viewer.sharedStateByAncestorId = {
    context: context.sharedState,
    board: { services: { scheduler: { markDirty } } },
  };
  const requestData = t.mock.method(viewer, "requestDataUpdate", () => {});
  viewer.initBindings();
  viewer.data = { tiles: [] };
  await viewer.updateContent();
  const tick = t.mock.method(viewer.tileManager, "tick");
  markDirty.mock.resetCalls();

  for (const [name, value] of [["scale", 2], ["angle", 30], ["offset", 3]]) {
    context.setDimension({ name, dimensionState: { value, brushing: false } });
    assert.equal(markDirty.mock.callCount(), 1, name);
    assert.equal(tick.mock.callCount(), 1, name);
    markDirty.mock.resetCalls();
    tick.mock.resetCalls();
  }
  assert.equal(viewer.camera.zoom, 2);
  assert.equal(viewer.camera.fov, 30);
  assert.ok(Math.abs(viewer.camera.position.x - 3) < 1e-10);
  assert.equal(requestData.mock.callCount(), 0);
  viewer.remove();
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
