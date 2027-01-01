// Check the session reader without a DOM, a running Context or any asset reads.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readSessionSpec } from "../../src/core/composition/sessionSpec.js";

const datasets = [{ id: "stator", url: "./metadata.json" }];
const filters = [{ id: "cases", datasetId: "stator" }];
const dimensions = [{ name: "station", value: 5 }];
const histogram = {
  type: "MetaDataHistogram",
  data: { filterId: "cases", property: "loss" },
  state: { range: [1, 2] },
};
const comparison = { id: "comparison", plots: [histogram] };
const profiles = { id: "profiles", plots: [{ type: "LineSeries", data: { filterId: "cases" } }] };
const session = { version: 1, datasets, filters, dimensions, boards: [comparison, profiles] };

test("a session and its blocks resolve the same resources in document order", () => {
  const first = { type: "Board", ...comparison };
  const second = { type: "Board", ...profiles };
  const declarations = { type: "Context", datasets, filters, dimensions };
  for (const input of [
    JSON.stringify(session),
    [declarations, first, second],
    [{ ...first, datasets, filters, dimensions }, second],
    [first, { ...second, filters }, { type: "Context", datasets, dimensions }],
  ]) {
    const parsed = readSessionSpec(input);
    assert.deepEqual(parsed, session);
    parsed.boards[0].plots[0].state.range[0] = 0;
    assert.deepEqual(histogram.state.range, [1, 2]);
  }
});

test("the reader rejects executable or non-JSON fields without invoking them", () => {
  const cyclic = { boards: [] };
  cyclic.boards.push(cyclic);
  for (const input of [
    cyclic,
    { get type() { assert.fail("Read the block type"); } },
    { boards: [{ get plots() { assert.fail("Read the plots"); } }] },
    { boards: Array(1) },
    { boards: [{ ...comparison, onChange() {} }] },
    { dimensions: [{ name: "time", value: Infinity }] },
    Object.create(session),
  ]) {
    assert.throws(() => readSessionSpec(input), TypeError);
  }
  assert.throws(() => readSessionSpec("{"), SyntaxError);
});

test("the reader rejects unsupported versions, block types and board fields", () => {
  for (const input of [
    null, { version: 2 }, { boards: comparison }, [comparison], [{ type: "Plot" }],
    { type: "Context", boards: [] }, { boards: [{ type: "Context" }] },
    { type: "Board", id: " ", plots: [] }, { type: "Board", id: "a", plots: [], boxes: [] },
    { ...session, boards: [{ ...comparison, layout: { columns: 0 } }] },
    { ...session, boards: [{ ...comparison, plots: [{ ...histogram, position: { x: 2 } }] }] },
  ]) {
    assert.throws(() => readSessionSpec(input), TypeError);
  }
});

test("duplicate identifiers and undeclared references are diagnosed across blocks", () => {
  const context = { type: "Context", datasets, filters, dimensions };
  const board = { type: "Board", ...comparison };
  for (const key of ["datasets", "filters", "dimensions"]) {
    assert.throws(() => readSessionSpec([context, { ...board, [key]: context[key] }]), /Duplicate/);
  }
  assert.throws(() => readSessionSpec([context, board, board]), /Duplicate board.*comparison/);
  assert.throws(() => readSessionSpec({ filters }), /Unknown dataset.*stator.*cases/);
  assert.throws(() => readSessionSpec(board), /Unknown filter.*cases.*comparison/);
});

const ctrl = { type: "GLTFViewer", data: { url: "./items/${itemId}/model.glb" } };
const fixed = { ...histogram, position: { x: 0, y: 0, width: 300, height: 200 } };

test("resident pins resolve the dataset and check known case IDs before loading", () => {
  const dataset = { id: "study", items: [{ itemId: 7, loss: 1 }] };
  function read(datasetId, itemIds) {
    const line = { type: "LineSeries", data: { datasetId, itemIds } };
    return readSessionSpec({ datasets: [dataset], boards: [{ id: "detail", plots: [line] }] });
  }
  assert.throws(() => read("missing", []), /Unknown dataset/);
  assert.throws(() => read("study", ["7"]), /Unknown itemId/);
});

test("a pin can only resume a declared filter on its own dataset", () => {
  const tables = [...datasets, { id: "other", url: "other.json" }];
  function read(data) {
    const line = { type: "LineSeries", data };
    return readSessionSpec({ datasets: tables, filters, boards: [{ id: "detail", plots: [line] }] });
  }
  const pin = { datasetId: "stator", itemIds: [], followFilterId: "cases" };
  assert.doesNotThrow(() => read(pin));
  assert.throws(() => read({ ...pin, followFilterId: "missing" }), /Unknown filter.*missing/);
  assert.throws(() => read({ ...pin, datasetId: "other" }), /cases.*dataset.*other/);
  assert.throws(() => read({ filterId: "cases", followFilterId: "cases" }), TypeError);
});

function readGroup(group) {
  const plot = { type: "PlotGroup", ...group };
  return readSessionSpec({ datasets, filters, boards: [{ id: "detail", plots: [plot] }] });
}

test("a group can arrange static plots, follow a filter or pin typed item IDs", () => {
  for (const group of [
    { plots: [fixed] },
    { data: { filterId: "cases" }, plots: [histogram], ctrl },
    { data: { itemIds: [1, "1"] }, ctrl },
  ]) {
    const { boards } = readGroup(group);
    assert.deepEqual(boards[0].plots, [{ type: "PlotGroup", ...group }]);
  }
});

test("generated viewers need one selection and a template that varies by item", () => {
  const data = { filterId: "cases" };
  for (const group of [
    { data }, { ctrl }, { data: { ...data, itemIds: ["one"] }, ctrl },
    { plots: [fixed, histogram] }, { data, plots: [fixed], ctrl },
    { data, ctrl: histogram }, { data, ctrl: { ...ctrl, position: fixed.position } },
    { data, ctrl: { ...ctrl, data: { url: "./model.glb" } } },
  ]) {
    assert.throws(() => readGroup(group), TypeError);
  }
});

test("nested plots and templates check their own references and plot constraints", () => {
  const data = { filterId: "cases" };
  const missingData = { ...histogram, data: { property: "loss" } };
  assert.throws(() => readGroup({ plots: [missingData] }), /items or filterId/);
  const badRange = { ...histogram, state: { range: [2, 1] } };
  assert.throws(() => readGroup({ plots: [badRange] }), /detail.*plots\[0\]\.plots\[0\].*range/);
  const missing = { ...ctrl, layout: { filterId: "missing" } };
  assert.throws(() => readGroup({ data, ctrl: missing }), /Unknown filter.*missing.*ctrl/);
  const badCamera = { ...ctrl, layout: { cameraUp: [0, 0, 0] } };
  assert.throws(() => readGroup({ data, ctrl: badCamera }), /ctrl.*cameraUp/);
});
