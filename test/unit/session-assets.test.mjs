// Exercise model resolution and generated viewers without a browser.
//
// The host supplies every byte. A removed viewer must never accept a late
// read, even if the host resolves its promise after cancellation.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { Observable } from "board-box";
import { PerspectiveCamera, Scene } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { SessionAssets } from "../../src/core/composition/sessionAssets.js";
import { PlotGroup } from "../../src/plot/PlotGroup.js";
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

test("a session validates GLB and TM3 bytes and never passes document URLs to loaders", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network read"));
  const remote = { ...model, data: { url: "https://example.org/model.glb" } };
  await assert.rejects(new SessionAssets().resolve(remote), /readAsset/);
  const broken = new SessionAssets({ readAsset: () => new ArrayBuffer(4) });
  await assert.rejects(broken.resolve(model), /Invalid GLB/);
  await assert.rejects(broken.resolve(tm3), /TM3/);

  const assets = new SessionAssets({ readAsset: url => url === tm3.data.url ? mesh : glb });
  assert.equal(await assets.resolve(tm3), mesh);
  const viewer = new Model({ data: await assets.resolve(model) });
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
  assets.dispose();
});

function groupWith(assets, data, ctrl, filters = []) {
  const group = new PlotGroup({ data, ctrl, sessionAssets: assets });
  group.sharedStateByAncestorId = { context: { state: { filters } } };
  group.sharedState = { state: { boxes: [] }, events: { boxes: { update: {} } } };
  group.requestUpdate = () => group.updateContent();
  group.initBindings();
  group.updateContent();
  return group;
}

test("a session group uses committed membership and keeps explicit and matching children", async t => {
  const readAsset = t.mock.fn(() => mesh);
  const assets = new SessionAssets({ readAsset });
  const filter = {
    id: "cases",
    itemIdsInFilter: new Observable({ state: { itemIds: [7] } }),
    highlightItemIds: new Observable({ state: { itemIds: [] } }),
  };
  const ctrl = {
    type: "TriMesh3D",
    position: { width: 350, height: 220 },
    data: { url: "./items/${itemId}/field.tm3" },
    layout: { title: "Field ${itemId}" },
  };
  const original = structuredClone(ctrl);
  const group = groupWith(assets, { filterId: "cases" }, ctrl, [filter]);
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
  group.remove();
  assert.equal(filter.itemIdsInFilter.observers.length, 0);
  assets.dispose();
});

test("removing one generated model aborts its read while other children remain active", async () => {
  const pending = [];
  const assets = new SessionAssets({
    readAsset: (url, signal) => new Promise(resolve => pending.push({ signal, resolve })),
  });
  const ctrl = { ...model, data: { url: "./assets/${itemId}.glb" } };
  const group = groupWith(assets, { itemIds: [0, "0"] }, ctrl);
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
  group.remove();
  assets.dispose();
});

test("session tiles defer reads until selected and cancel them when the viewer closes", async t => {
  const pending = [];
  const assets = new SessionAssets({
    readAsset: (url, signal) => new Promise(resolve => pending.push({ url, signal, resolve })),
  });
  const tiles = [{ tileId: 0, url: "./tile.glb" }];
  const data = await assets.resolve({ type: "ExtractTilesViewer", data: { manifest: { tiles } } });
  assert.equal(pending.length, 0);
  const viewer = new Tiles({ data });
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
  viewer.data = await assets.resolve({ type: "ExtractTilesViewer", data: { tiles } });
  viewer.updateContent();
  viewer.remove();
  assert.equal(pending[1].signal.aborted, true);
  pending[1].resolve(glb);
  await settle();
  assert.equal(parse.mock.callCount(), 1);
  assets.dispose();
});

test("a host or a board can cancel a static asset read", async () => {
  for (const closeHost of [true, false]) {
    const host = new AbortController();
    const deferred = Promise.withResolvers();
    const assets = new SessionAssets({ signal: host.signal, readAsset: () => deferred.promise });
    const load = assets.resolve(model);
    if (closeHost) {
      host.abort();
    } else {
      assets.dispose();
    }
    deferred.resolve(glb);
    await assert.rejects(load, { name: "AbortError" });
    await assert.rejects(assets.resolve(model), { name: "AbortError" });
    assets.dispose();
  }
});
