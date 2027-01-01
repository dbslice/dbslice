// Exercise model resolution and generated viewers without a browser.
//
// The host supplies every byte. A removed viewer must never accept a late
// read, even if the host resolves its promise after cancellation.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { Mesh, PerspectiveCamera, Scene } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Context } from "../../src/core/Context.js";
import { Box } from "../../src/core/Box.js";
import { readSessionSpec } from "../../src/core/composition/sessionSpec.js";
import { BoardAssets } from "../../src/core/services/BoardAssets.js";
import { Plot } from "../../src/plot/Plot.js";
import { Component as Tiles } from "../../src/plot/ExtractTilesViewer.js";
import { Component as Model, prepareInputs as prepareModel } from "../../src/plot/GLTFViewer.js";

function bytes(path) {
  const file = readFileSync(path);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
}

const glb = bytes("test/plot-tests/markdown/assets/run_190.glb");
const mesh = bytes("test/data/item_00/f_plane_xmid.tm3");
const model = { type: "GLTFViewer", data: { url: "./assets/model.glb" } };
const tm3 = { type: "TriMesh3D", data: { url: "./assets/mesh.tm3" } };
const field = {
  id: "field", type: "triMesh", urlTemplate: "${itemId}/${time}/${station}-${time}.tm3",
  dimensions: {
    time: { min: 1, max: 8, step: 2, offset: 1, multiplier: 2 },
    station: { min: 0, max: 1, step: 0.1 },
  },
};
const binding = { sourceId: "field", dimensions: { time: "clock", station: 0.3 } };
const selected = { type: "TriMesh3D", data: { datasetId: "cases", itemId: "A/B", ...binding } };
const groupSpec = {
  type: "PlotGroup", data: { filterId: "visible" }, ctrl: { type: "TriMesh3D", data: binding },
};

function study(plot, source = field) {
  return {
    datasets: [{ id: "cases", items: [{ itemId: 0 }, { itemId: "A/B" }], sources: [source] }],
    filters: [{ id: "visible", datasetId: "cases" }],
    dimensions: [{ name: "clock", value: 0 }],
    boards: [{ id: "comparison", plots: [plot] }],
  };
}

function createContext(t) {
  const context = new Context();
  t.after(() => context.dispose());
  return context;
}

// Exercise the normal subscriptions without creating a WebGL surface.
function bindViewer(board) {
  const plot = board.boxes[0].component;
  plot.requestUpdate = () => {};
  Plot.prototype.initBindings.call(plot);
  return plot;
}

test("viewer templates must resolve one dataset, its cases and all dimension names", async t => {
  const context = createContext(t);
  const readAsset = t.mock.fn();
  const mixedOrigins = { ...binding, url: "${itemId}" };
  const missingStation = { ...binding, dimensions: { time: "clock" } };
  const extraAxis = { ...binding, dimensions: { ...binding.dimensions, x: 1 } };
  const unknownClock = { ...selected.data, dimensions: { time: "missing", station: 0 } };
  const invalidPlots = {
    "invalid group brush setting": { ...groupSpec, layout: { updateDuringBrushing: "false" } },
    "invalid viewer brush setting": { ...selected, layout: { updateDuringBrushing: 1 } },
    "pinned group without dataset": { ...groupSpec, data: { itemIds: [0] } },
    "resume filter without a pin": { ...groupSpec, data: { filterId: "visible", followFilterId: "visible" } },
    "group pins numeric ID as text": { ...groupSpec, data: { datasetId: "cases", itemIds: ["0"] } },
    "dataset alongside filter": { ...groupSpec, data: { datasetId: "cases", filterId: "visible" } },
    "template specifies its own case": { ...groupSpec, ctrl: selected },
    "URL alongside source": { ...groupSpec, ctrl: { ...groupSpec.ctrl, data: mixedOrigins } },
    "missing dimension": { ...groupSpec, ctrl: { ...groupSpec.ctrl, data: missingStation } },
    "undeclared dimension": { ...groupSpec, ctrl: { ...groupSpec.ctrl, data: extraAxis } },
    "individual viewer without case or dataset": { ...selected, data: binding },
    "viewer uses numeric ID as text": { ...selected, data: { ...selected.data, itemId: "0" } },
    "unknown live dimension": { ...selected, data: unknownClock },
  };
  for (const [reason, plot] of Object.entries(invalidPlots)) {
    assert.throws(() => readSessionSpec(study(plot)), TypeError, reason);
  }

  const invalidSourceChanges = {
    "wrong source type": { type: "gltf" },
    "profile transform on mesh": { transform: "lineSeriesFromLines" },
    "transform settings on mesh": { config: {} },
    "missing case placeholder": { urlTemplate: "fixed/${station}/${time}" },
    "missing time placeholder": { urlTemplate: "${itemId}/${station}" },
    "undeclared placeholder": { urlTemplate: field.urlTemplate + "${other}" },
  };
  for (const [reason, change] of Object.entries(invalidSourceChanges)) {
    const spec = study(groupSpec, { ...field, ...change });
    await assert.rejects(context.addSessionFromSpec(spec, { readAsset }), TypeError, reason);
  }

  assert.equal(readAsset.mock.callCount(), 0);
  assert.equal(context.getDimension("clock"), undefined);
  assert.equal(context.boards.length, 0);
});

test("an individual viewer maps physical values, skips repeat URLs and saves its binding", async t => {
  const context = createContext(t);
  const readAsset = t.mock.fn(() => mesh);
  const { boards, ...resources } = study(selected);
  await context.addSessionFromSpec(resources);
  const board = await context.addBoardFromSpec(boards[0], { readAsset });
  const plot = bindViewer(board);
  assert.equal(readAsset.mock.callCount(), 0);
  assert.equal(await plot.getData(), true);
  assert.equal(plot.data, mesh);
  const change = (value, brushing = false) =>
    context.setDimension({ name: "clock", dimensionState: { value, brushing } });
  change(1, true);
  assert.equal(await plot.getData(), false);
  for (const value of [1, 1.1, 100, -100]) {
    change(value);
    assert.equal(await plot.getData(), true);
  }
  assert.deepEqual(readAsset.mock.calls.map(call => call.arguments[0]), [
    "A%2FB/3/0.3-3.tm3", "A%2FB/5/0.3-5.tm3", "A%2FB/7/0.3-7.tm3", "A%2FB/1/0.3-1.tm3",
  ]);
  const saved = context.toSpec();
  assert.deepEqual(saved.boards[0].plots[0], selected);
  assert.deepEqual(saved.dimensions, [{ name: "clock", value: -100 }]);
  context.removeBoard(board.id);
  assert.equal(context.getDimension("clock").observers.length, 0);
  const [copy] = await createContext(t).addSessionFromSpec(saved, { readAsset });
  assert.equal(await bindViewer(copy).getData(), true);
  assert.equal(readAsset.mock.calls.at(-1).arguments[0], "A%2FB/1/0.3-1.tm3");
});

test("saving during a mesh read restores the latest clock on a fresh host", async t => {
  const context = createContext(t);
  const pending = Promise.withResolvers();
  const readAsset = t.mock.fn(url => url === "A%2FB/3/0.3-3.tm3" ? mesh : pending.promise);
  const [board] = await context.addSessionFromSpec(study(selected), { readAsset });
  const plot = bindViewer(board);
  assert.equal(await plot.getData(), true);

  context.setDimension({ name: "clock", dimensionState: { value: 1, brushing: false } });
  const reading = plot.getData();
  const [url, signal] = readAsset.mock.calls[1].arguments;
  assert.equal(url, "A%2FB/5/0.3-5.tm3");

  const saved = context.toSpec();
  const expected = study(selected);
  expected.dimensions = [{ name: "clock", value: 1 }];
  assert.deepEqual(saved, readSessionSpec(expected));
  assert.equal(signal.aborted, false);
  context.removeBoard(board.id);
  assert.equal(signal.aborted, true);

  const freshMesh = mesh.slice(0);
  const host = { readAsset: t.mock.fn(() => freshMesh) };
  const restored = createContext(t);
  const [reopened] = await restored.addSessionFromSpec(JSON.stringify(saved), host);
  const copy = bindViewer(reopened);
  assert.equal(await copy.getData(), true);
  assert.deepEqual(host.readAsset.mock.calls.map(call => call.arguments[0]), [url]);

  pending.resolve(mesh);
  assert.equal(await reading, false);
  assert.equal(copy.data, freshMesh);
  assert.deepEqual(restored.toSpec(), saved);
});

test("a viewer can preview a slider, supersede a read and retry a failed sample", async t => {
  const context = createContext(t);
  const pending = [];
  const spec = study(selected, { ...field, updateDuringBrushing: true });
  const [board] = await context.addSessionFromSpec(spec, {
    readAsset(url, signal) {
      const read = Promise.withResolvers();
      pending.push({ ...read, url, signal });
      return read.promise;
    },
  });
  const plot = bindViewer(board);
  const previous = plot.getData();
  const move = brushing => context.setDimension({ name: "clock", dimensionState: { value: 1, brushing } });
  move(true);
  const next = plot.getData();
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve(new ArrayBuffer(0));
  assert.equal(await next, false);
  assert.match(plot.fetchError.message, /TM3/);
  move(false);
  const retry = plot.getData();
  assert.equal(pending[1].url, pending[2].url);
  pending[2].resolve(mesh);
  assert.equal(await retry, true);
  pending[0].resolve(new ArrayBuffer(0));
  assert.equal(await previous, false);
  assert.equal(plot.data, mesh);
  assert.equal(plot.fetchError, null);
});

test("a direct viewer resolves a Context dimension and discards a superseded GLB parse", async t => {
  const context = createContext(t);
  const source = { ...field, type: "gltf", urlTemplate: "${itemId}/${time}/${station}.glb" };
  const { datasets, dimensions } = study(selected, source);
  await context.addSessionFromSpec({ datasets, dimensions });
  const replacement = Promise.withResolvers();
  context.readAsset = t.mock.fn(url => url === "0/3/0.3.glb" ? glb : replacement.promise);
  const data = { ...selected.data, itemId: 0 };
  const viewer = new Model(prepareModel({ data }, context));
  const board = context.addBoard({ boxes: [new Box({ component: viewer })] });
  bindViewer(board);
  viewer.scene = new Scene();
  const parsing = Promise.withResolvers();
  t.mock.method(GLTFLoader.prototype, "parseAsync", () => parsing.promise);
  assert.equal(await viewer.getData(), true);
  const drawing = viewer.updateContent();
  context.setDimension({ name: "clock", dimensionState: { value: 1 } });
  const reading = viewer.getData();
  assert.equal(context.readAsset.mock.calls[1].arguments[0], "0/5/0.3.glb");
  const stale = new Mesh();
  const disposed = t.mock.method(stale.geometry, "dispose");
  parsing.resolve({ scene: stale });
  await drawing;
  assert.equal(viewer.modelRoot, null);
  assert.equal(disposed.mock.callCount(), 1);
  replacement.resolve(new ArrayBuffer(0));
  assert.equal(await reading, false);
  assert.match(viewer.fetchError.message, /Invalid GLB/);
});

test("decimal stations round consistently at midpoints and use a clean zero in paths", async t => {
  const source = { ...field, dimensions: { ...field.dimensions, station: { min: -0.3, max: 1, step: 0.1 } } };
  const data = { ...selected.data, dimensions: { station: "clock", time: 0 } };
  const context = createContext(t);
  const readAsset = t.mock.fn(() => mesh);
  const [board] = await context.addSessionFromSpec(study({ ...selected, data }, source), { readAsset });
  const plot = bindViewer(board);
  for (const value of [0, 0.15, 0.25, 0.35, 2]) {
    context.setDimension({ name: "clock", dimensionState: { value } });
    assert.equal(await plot.getData(), true);
  }
  assert.deepEqual(readAsset.mock.calls.map(call => call.arguments[0]), [
    "A%2FB/3/0-3.tm3", "A%2FB/3/0.2-3.tm3", "A%2FB/3/0.3-3.tm3",
    "A%2FB/3/0.4-3.tm3", "A%2FB/3/1-3.tm3",
  ]);
});

async function openGroup(t, spec, readAsset) {
  const context = createContext(t);
  const [board] = await context.addSessionFromSpec(spec, { readAsset });
  const [box] = board.boxes;
  const group = box.component;
  group.requestUpdate = () => {};
  group.initBindings();
  return { context, box, group };
}

test("pinning a named group keeps dataset identity, empty membership and the child template", async t => {
  const spec = study(groupSpec);
  spec.datasets.push({ ...spec.datasets[0], id: "elsewhere" });
  spec.filters.push({ id: "foreign", datasetId: "elsewhere" });
  const readAsset = t.mock.fn(() => mesh);
  const { context, box } = await openGroup(t, spec, readAsset);
  assert.throws(() => box.fetchDataByFilter({ filterId: "foreign" }), /Cannot bind/);
  assert.throws(() => box.fetchDataByItemIds({ itemIds: ["0"] }), /itemId/);
  box.fetchDataByItemIds({ itemIds: [] });
  const saved = context.toSpec();
  const [pinned] = saved.boards[0].plots;
  assert.deepEqual(pinned.data, { datasetId: "cases", itemIds: [] });
  assert.deepEqual(pinned.ctrl, groupSpec.ctrl);
  const copy = await openGroup(t, saved, readAsset);
  assert.deepEqual(copy.group.itemSelection.itemIds, []);
  copy.box.fetchDataByFilter({ filterId: "visible" });
  assert.deepEqual(copy.group.toSpec().data, groupSpec.data);
  assert.equal(readAsset.mock.callCount(), 0);
});

test("a pinned viewer group resumes membership independently of its template's highlights", async t => {
  const ctrl = { ...groupSpec.ctrl, layout: { filterId: "hover" } };
  const input = study({ ...groupSpec, ctrl });
  input.filters.push({ id: "hover", datasetId: "cases" });
  const readAsset = t.mock.fn();
  const { context, box } = await openGroup(t, input, readAsset);
  box.fetchDataByItemIds({ itemIds: [0] });

  const copy = await openGroup(t, context.toSpec(), readAsset);
  const selection = copy.group.itemSelection;
  assert.deepEqual(selection.itemIds, [0]);
  copy.box.fetchDataByFilter({ filterId: selection.followFilterId });
  assert.equal(copy.group.filter.id, "visible");
  assert.equal(copy.group.highlightFilter.id, "hover");
  assert.deepEqual(copy.group.toSpec().data, groupSpec.data);
  assert.equal(readAsset.mock.callCount(), 0);
});

test("a session validates GLB and TM3 bytes and never passes document URLs to loaders", async t => {
  const context = createContext(t);
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network read"));
  const broken = { readAsset: () => new ArrayBuffer(4) };
  await assert.rejects(context.addBoardFromSpec({ id: "models", plots: [model] }, broken), /Invalid GLB/);
  await assert.rejects(context.addBoardFromSpec({ id: "models", plots: [tm3] }, broken), /TM3/);

  const board = await context.addBoardFromSpec({ id: "models", plots: [tm3, model] }, {
    readAsset: url => url === tm3.data.url ? mesh : glb,
  });
  assert.equal(board.boxes[0].component.data, mesh);
  const viewer = new Model({ data: board.boxes[1].component.data });
  viewer.scene = new Scene();
  const parse = t.mock.method(GLTFLoader.prototype, "parseAsync");
  await viewer.updateContent();
  await viewer.updateContent();
  assert.equal(parse.mock.callCount(), 1);
  const call = parse.mock.calls[0];
  assert.equal(call.arguments[0], glb);
  assert.throws(() => call.this.manager.resolveURL("extra.bin"), /External resources/);
  assert.ok(viewer.modelRoot);
  assert.equal(fetch.mock.callCount(), 0);
  viewer.remove();
});

test("static and deferred assets require a host reader before registration", async t => {
  const context = createContext(t);
  const remote = { ...model, data: { url: "https://example.org/model.glb" } };
  const ctrl = { ...model, data: { url: "./assets/${itemId}.glb" } };
  const group = { type: "PlotGroup", data: { itemIds: [] }, ctrl };
  const tiles = { type: "ExtractTilesViewer", data: { tiles: [] } };
  for (const plot of [remote, group, tiles]) {
    await assert.rejects(context.addBoardFromSpec({ id: "test", plots: [plot] }), /readAsset/);
  }
  assert.equal(context.boards.length, 0);
});

async function groupWith(context, readAsset, data, ctrl) {
  const board = await context.addBoardFromSpec({
    id: "models", plots: [{ type: "PlotGroup", data, ctrl }],
  }, { readAsset });
  const group = board.boxes[0].component;
  // Capture requests to change the children without mounting them.
  group.sharedState = { state: { boxes: [] }, events: { boxes: { update: {} } } };
  group.requestUpdate = () => group.updateContent();
  group.initBindings();
  group.updateContent();
  return group;
}

test("a session group uses committed membership and keeps explicit and matching children", async t => {
  const readAsset = t.mock.fn(() => mesh);
  const context = createContext(t);
  await context.addSessionFromSpec({
    datasets: [{ id: "table", items: [{ itemId: 7 }] }],
    filters: [{ id: "cases", datasetId: "table" }],
  });
  const filter = context.getFilter("cases");
  const ctrl = {
    type: "TriMesh3D",
    position: { width: 350, height: 220 },
    data: { url: "./items/${itemId}/field.tm3" },
    layout: { title: "Field ${itemId}" },
  };
  const original = structuredClone(ctrl);
  const group = await groupWith(context, readAsset, { filterId: "cases" }, ctrl);
  const changes = group.boxEvents.boxes.update;
  const [box] = changes.state.boxesToAdd;
  assert.equal(box.persist, false);
  assert.equal(box.width, 350);
  assert.equal(box.height, 220);
  assert.equal(box.component.layout.filterId, "cases");
  assert.equal(box.component.itemId, 7);
  assert.equal(readAsset.mock.callCount(), 0);
  assert.equal(await box.component.getData(), true);
  assert.equal(readAsset.mock.calls[0].arguments[0], "./items/7/field.tm3");
  assert.equal(box.component.data, mesh);

  group.boxState.boxes = [
    { boxId: "manual", itemId: 10 },
    { boxId: "retained", persist: false, itemId: 7 },
    { boxId: "removed", persist: false, itemId: "7" },
  ];
  const before = changes.state;
  filter.itemIdsInFilter.state = { itemIds: [], brushing: true };
  assert.equal(changes.state, before);
  filter.itemIdsInFilter.state = { itemIds: [7, "A/B"], brushing: false };
  assert.deepEqual(changes.state.boxesToRemove, ["removed"]);
  const [next] = changes.state.boxesToAdd;
  assert.equal(next.component.layout.title, "Field A/B");
  assert.equal(await next.component.getData(), true);
  assert.equal(readAsset.mock.calls[1].arguments[0], "./items/A%2FB/field.tm3");
  assert.deepEqual(ctrl, original);
  next.component.remove();
  box.component.remove();
  context.removeBoard(group.boardId);
  assert.equal(filter.itemIdsInFilter.observers.length, 0);
});

test("removing one generated model aborts its read while other children remain active", async t => {
  const pending = [];
  const readAsset = (url, signal) => new Promise(resolve => pending.push({ signal, resolve }));
  const ctrl = { ...model, data: { url: "./assets/${itemId}.glb" } };
  const group = await groupWith(createContext(t), readAsset, { itemIds: [0, "0"] }, ctrl);
  const [first, second] = group.boxEvents.boxes.update.state.boxesToAdd;
  const reads = [first.component.getData(), second.component.getData()];
  first.component.remove();
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(pending[1].signal.aborted, false);
  pending[0].resolve(glb);
  pending[1].resolve(glb);
  assert.deepEqual(await Promise.all(reads), [false, true]);
  assert.equal(first.component.lastData, null);
  assert.equal(second.component.data.glb, glb);
  second.component.remove();
});

test("removing a board cancels a generated request even before the child mounts", async t => {
  const context = createContext(t);
  const deferred = Promise.withResolvers();
  const readAsset = t.mock.fn(() => deferred.promise);
  const ctrl = { ...model, data: { url: "./assets/${itemId}.glb" } };
  const group = await groupWith(context, readAsset, { itemIds: [7] }, ctrl);
  const [child] = group.boxEvents.boxes.update.state.boxesToAdd;
  const request = new AbortController();
  const result = child.component.fetchData.resolve(request.signal);
  const [, signal] = readAsset.mock.calls[0].arguments;
  context.removeBoard(group.boardId);
  assert.equal(signal.aborted, true);
  assert.equal(request.signal.aborted, false);
  deferred.resolve(glb);
  await assert.rejects(result, { name: "AbortError" });
  child.component.remove();
});

test("session tiles defer reads until selected and cancel them when the viewer closes", async t => {
  const pending = [];
  const context = createContext(t);
  const readAsset = (url, signal) => new Promise(resolve => pending.push({ url, signal, resolve }));
  const tiles = [{ tileId: 0, url: "./tile.glb" }];
  const board = await context.addBoardFromSpec({
    id: "models",
    plots: [
      { type: "ExtractTilesViewer", data: { manifest: { tiles } } },
      { type: "ExtractTilesViewer", data: { tiles } },
    ],
  }, { readAsset });
  assert.equal(pending.length, 0);
  const viewer = new Tiles({ data: board.boxes[0].component.data });
  viewer.scene = new Scene();
  viewer.camera = new PerspectiveCamera();
  viewer.renderer = {};
  viewer.updateContent();
  assert.equal(pending[0].url, "./tile.glb");
  const parse = t.mock.method(GLTFLoader.prototype, "parseAsync");
  pending[0].resolve(glb);
  await settle();
  assert.ok(viewer.tileManager.tiles.has(0));
  assert.equal(parse.mock.callCount(), 1);
  viewer.data = board.boxes[1].component.data;
  viewer.updateContent();
  viewer.remove();
  assert.equal(pending[1].signal.aborted, true);
  pending[1].resolve(glb);
  await settle();
  assert.equal(parse.mock.callCount(), 1);
});

test("a host or a board can cancel a static asset read", async () => {
  for (const closeHost of [true, false]) {
    const host = new AbortController();
    const deferred = Promise.withResolvers();
    const assets = new BoardAssets({ signal: host.signal, readAsset: () => deferred.promise });
    const load = assets.read(model.data.url);
    if (closeHost) {
      host.abort();
    } else {
      assets.dispose();
    }
    deferred.resolve(glb);
    await assert.rejects(load, { name: "AbortError" });
    await assert.rejects(assets.read(model.data.url), { name: "AbortError" });
    assets.dispose();
  }
});
