// Exercise model definitions directly, independently of the session loader.
//
// A declaration can be checked offline. Only the supplied reader may open
// a model, and tile URLs stay private until a tile is actually requested.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkSchema } from "../../src/core/model/checkJson.js";
import * as GLTFViewer from "../../src/plot/GLTFViewer.js";
import * as TriMesh3D from "../../src/plot/TriMesh3D.js";
import * as ExtractTilesViewer from "../../src/plot/ExtractTilesViewer.js";

const model = new Uint8Array(readFileSync("test/plot-tests/markdown/assets/run_190.glb")).buffer;
const mesh = new Uint8Array(readFileSync("test/data/item_00/f_plane_xmid.tm3")).buffer;

test("single-model definitions describe their own per-case template inputs", () => {
  for (const definition of [GLTFViewer, TriMesh3D]) {
    const check = data => checkSchema(data, definition.templateSchema, "data");
    check({ url: "./${itemId}/model" });
    assert.throws(() => check({ url: "./fixed/model" }), /url/);
    assert.throws(() => check({ url: "./${itemId}/model", itemId: 1 }), /itemId/);
  }
  assert.equal(ExtractTilesViewer.templateSchema, undefined);
});

test("model declarations stay intact while the host supplies GLB or TM3 bytes", async () => {
  const { signal } = new AbortController();
  for (const [definition, bytes, expected] of [
    [GLTFViewer, model, /Invalid GLB/],
    [TriMesh3D, mesh, /TM3/],
  ]) {
    const data = Object.freeze({ itemId: 0, url: "./asset" });
    const inputs = Object.freeze({ data });
    assert.equal(definition.prepareInputs(inputs), inputs);
    const loaded = await definition.loadData(data, (url, requestSignal) => {
      assert.equal(url, data.url);
      assert.equal(requestSignal, signal);
      return bytes;
    }, signal);
    assert.equal(loaded.glb ?? loaded, bytes);
    assert.equal(loaded.url, undefined);
    await assert.rejects(definition.loadData(data, () => new ArrayBuffer(0), signal), expected);
  }
});

test("tile reads use the viewer signal and validate each selected tile", async t => {
  const rows = [{ tileId: 1, url: "good.glb" }, { tileId: "1", url: "bad.glb" }];
  const data = { manifest: { tiles: rows } };
  const before = structuredClone(data);
  const { signal } = new AbortController();
  const readAsset = t.mock.fn((url, requestSignal) => {
    assert.equal(requestSignal, signal);
    return url === "good.glb" ? model : new ArrayBuffer(0);
  });
  const inputs = { data };
  assert.equal(ExtractTilesViewer.prepareInputs(inputs), inputs);
  const { tiles } = await ExtractTilesViewer.loadData(data, readAsset);
  assert.equal(readAsset.mock.callCount(), 0);
  assert.deepEqual(tiles.map(tile => tile.tileId), [1, "1"]);
  assert.ok(tiles.every(tile => !Object.hasOwn(tile, "url")));
  assert.equal(await tiles[0].readGLB(signal), model);
  await assert.rejects(tiles[1].readGLB(signal), /Invalid GLB/);
  assert.equal(readAsset.mock.callCount(), 2);
  assert.deepEqual(data, before);
});

test("a deferred tile read follows both the original request and the current viewer", async () => {
  const data = { tiles: [{ tileId: "leaf", url: "leaf.glb" }] };
  for (const cancelViewer of [true, false]) {
    const request = new AbortController();
    const viewer = new AbortController();
    const readAsset = (url, signal) => {
      signal.throwIfAborted();
      return model;
    };
    const { tiles } = await ExtractTilesViewer.loadData(data, readAsset, request.signal);
    const controller = cancelViewer ? viewer : request;
    controller.abort();
    await assert.rejects(tiles[0].readGLB(viewer.signal), { name: "AbortError" });
  }
});
