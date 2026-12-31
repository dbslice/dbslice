// Exercise model resolution and generated viewers without a browser.
//
// The host supplies every byte. A removed viewer must never accept a late
// read, even if the host resolves its promise after cancellation.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { PerspectiveCamera, Scene } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Context } from "../../src/core/Context.js";
import { BoardAssets } from "../../src/core/services/BoardAssets.js";
import { Component as Tiles } from "../../src/plot/ExtractTilesViewer.js";
import { Component as Model } from "../../src/plot/GLTFViewer.js";

function bytes(path) {
  const file = readFileSync(path);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
}

const glb = bytes("test/plot-tests/markdown/assets/run_190.glb");
const mesh = bytes("test/data/item_00/f_plane_xmid.tm3");
const model = { type: "GLTFViewer", data: { url: "./assets/model.glb" } };
const tm3 = { type: "TriMesh3D", data: { url: "./assets/mesh.tm3" } };

function createContext(t) {
  const context = new Context();
  t.after(() => context.dispose());
  return context;
}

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
