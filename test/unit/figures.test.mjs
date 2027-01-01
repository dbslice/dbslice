// Exercise version 1 input and its translation to unmounted boards without a DOM.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Context } from "dbslice";
import { readFigure, validateFigure } from "dbslice/figures";
import { figureBoard } from "../../integrations/figure-v1.js";

const histogram = {
  version: 1,
  id: "loss",
  type: "MetaDataHistogram",
  data: {
    property: "Hub loss",
    items: [{ itemId: 7, "Hub loss": 0 }, { itemId: "7", "Hub loss": 0.05 }],
  },
  layout: { colour: "#16766e", xTickNumber: 7, yTickNumber: 4, grid: false },
  state: { range: [0, 0.04] },
};
const scatter = {
  version: 1,
  id: "lean",
  type: "MetaDataScatter",
  data: {
    xProperty: "angle",
    yProperty: "loss",
    cProperty: "angle",
    items: [{ itemId: 0, angle: 2, loss: 0.01, label: "Design A" }],
  },
  layout: {
    title: "Loss < 0.02",
    xLabel: "Lean (°)",
    yLabel: "Loss",
    legend: true,
    legendTitle: "Lean",
    legendFormat: ".3f",
    colourMap: ["#236b9F", "#bf5727"],
    xRange: [-5, 5],
    yRange: [1, 0],
  },
};
const bars = {
  version: 1,
  id: "groups",
  type: "MetaDataBarChart",
  data: {
    property: "group",
    items: [{ itemId: 0, group: 7 }, { itemId: 1, group: "7" }],
  },
  state: { selectedKeys: [7, "7"] },
};
const ranks = {
  version: 1,
  id: "rank",
  type: "MetaDataRankCorrBarChart",
  data: {
    inputProperties: ["a", "b"],
    outputProperty: "loss",
    items: [
      { itemId: "A", a: 0, b: 10, loss: 0.05 },
      { itemId: "B", a: 1, b: 10, loss: 0.02 },
      { itemId: "C", a: 1, b: 12, loss: 0.02 },
    ],
  },
};
const profile = {
  itemId: 7,
  label: "Exit profile",
  cKey: "revised",
  data: [{ x: 2, y: 1 }, { x: 0, y: 2 }],
};
const lines = {
  version: 1,
  id: "exit",
  type: "LineSeries",
  data: { series: [profile, { itemId: "7", data: [{ x: 0, y: 1 }] }] },
  layout: { lineWidth: 1.5 },
};
const model = {
  version: 1,
  id: "shape",
  type: "GLTFViewer",
  data: { itemId: "run_190", url: "./assets/run_190.glb" },
  layout: { title: "Geometry", cameraDirection: [-1, 0.5, 0.5], cameraUp: [0, 0, 1] },
};

test("readFigure preserves typed IDs, row order and optional settings across types", () => {
  const schema = new URL(import.meta.resolve("dbslice/figure-v1.schema.json"));
  const { oneOf } = JSON.parse(readFileSync(schema, "utf8"));
  const types = oneOf.map((rule) => rule.properties.type.const);
  const figures = [histogram, scatter, bars, ranks, lines, model];
  assert.deepEqual(types.sort(), figures.map(figure => figure.type).sort());
  for (const figure of figures) {
    const copy = readFigure(JSON.stringify(figure));
    assert.equal(validateFigure(copy), copy);
    assert.deepEqual(copy, figure);
  }
});

test("each version 1 figure opens as one private board plot with the author's state", async t => {
  const context = new Context();
  t.after(() => context.dispose());
  const readAsset = t.mock.fn(url => {
    assert.equal(url, model.data.url);
    const bytes = readFileSync("test/plot-tests/markdown/assets/run_190.glb");
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  });

  for (const figure of [histogram, scatter, bars, ranks, lines, model]) {
    const original = structuredClone(figure);
    const block = figureBoard(validateFigure(figure));
    assert.equal(block.type, "Board");
    assert.equal(block.id, figure.id);
    const board = await context.addBoardFromSpec(block, { embedded: true, readAsset });
    assert.equal(board.boxes.length, 1);
    const plot = board.boxes[0].component;
    assert.equal(plot.componentType, figure.type);
    assert.deepEqual(plot.spec.data, figure.data);
    for (const [key, value] of Object.entries(figure.layout ?? {})) {
      assert.deepEqual(plot.layout[key], value);
    }
    assert.deepEqual(plot.toSpec().state, figure.state);
    if (figure === histogram) {
      assert.deepEqual(plot.filter.itemIdsInFilter.state.itemIds, [7]);
    } else if (figure === bars) {
      assert.deepEqual(plot.filter.getSelection("group", "selectedKeys"), [7, "7"]);
    } else if (figure === model) {
      assert.deepEqual(plot.layout.margin, { top: 0, right: 0, bottom: 0, left: 0 });
    }
    assert.deepEqual(figure, original);
  }
  assert.equal(readAsset.mock.callCount(), 1);
  assert.deepEqual(context.toSpec().filters, []);
});

test("a GLB figure requests only a local attachment and a well-defined camera", () => {
  validateFigure({ ...model, data: { url: "./assets/exit plane.glb" }, layout: {} });
  for (const url of [
    "https://example.org/mesh.glb", "/assets/a.glb", "data:model/gltf-binary,AAA",
    "./assets/../../mesh.glb", "./assets/%2e%2e/a.glb", "./assets/a.gltf",
    "./assets/a.glb?b", "./assets/..\\private.glb", "./assets/a.glb\n", "./ASSETS/a.glb", 12,
  ]) {
    assert.throws(() => validateFigure({ ...model, data: { url } }), /data.url/);
  }
  for (const layout of [
    { cameraDirection: [0, 1] }, { cameraDirection: [0, 0, 0] }, { cameraUp: [1, 0, Infinity] },
    { cameraUp: [0, 0, 1] }, { cameraDirection: [0, -2, 0] }, { grid: true },
  ]) {
    assert.throws(() => validateFigure({ ...model, layout }), /camera|grid/);
  }
  assert.throws(() => validateFigure({ ...model, state: { range: [] } }), /range/);
});

test("read the published example without network access or a board", () => {
  const path = new URL("../../docs/FIGURE_FORMAT.md", import.meta.url);
  const json = readFileSync(path, "utf8").match(/^```dbslice\r?\n([\s\S]*?)^```/m)[1];
  const figure = readFigure(json);
  const [min, max] = figure.state.range;
  const { property, items } = figure.data;
  assert.equal(items.length, 3);
  const selected = items.filter((row) => min <= row[property] && row[property] <= max);
  assert.deepEqual(selected.map((row) => row.itemId), ["run_190", "run_205"]);
});

test("reject malformed input, unknown fields, unsupported versions and unsupported types", () => {
  assert.throws(() => readFigure(histogram), /text/);
  assert.throws(() => readFigure("{bad"), SyntaxError);
  assert.throws(() => readFigure("null"), /object/);
  assert.throws(() => readFigure("[]"), /object/);
  assert.throws(() => readFigure('{"figureRef":"url"}'), /figureRef/);
  for (const change of [
    { version: "1" }, { version: 2 }, { id: " " }, { id: 7 }, { type: "toString" },
    { data: null }, { data: [] }, { layout: null }, { state: null },
    { fetchData: {} }, { onBrush: () => {} }, { property: "x" }, { state: { zoom: 2 } },
  ]) {
    assert.throws(() => validateFigure({ ...histogram, ...change }), TypeError);
  }
});

test("a figure cannot opt into board bindings, hidden measurements or callbacks", () => {
  const row = {
    itemId: 1,
    get loss() {
      assert.fail("The measurement getter ran.");
    },
  };
  const data = { property: "loss", items: [row] };
  assert.throws(() => validateFigure({ ...histogram, data }), /JSON field.*items\[0\]\.loss/);
  assert.throws(() => validateFigure({
    ...histogram, data: { property: "loss", filterId: "cases" },
  }), /data\.filterId/);
  assert.throws(() => validateFigure({
    ...lines, data: { url: "./assets/profiles.json" },
  }), /data\.url/);
  assert.throws(() => validateFigure({
    ...model, data: { sourceId: "mesh", datasetId: "data", itemId: 7 },
  }), /data\.sourceId/);
  const items = scatter.data.items.map(item => ({ ...item, private: 1 }));
  assert.throws(() => validateFigure({
    ...scatter, data: { ...scatter.data, items },
  }), /data\.items\[0\]\.private/);
  assert.throws(() => validateFigure({
    ...scatter, layout: { legendFormat: ".10f" },
  }), /layout\.legendFormat/);
});

test("require one complete row per typed ID and finite measurements including zero", () => {
  const { data } = histogram;
  const withRows = items => validateFigure({ ...histogram, data: { ...data, items } });
  assert.throws(() => withRows([]), /data.items/);
  assert.throws(() => withRows([data.items[0], data.items[0]]), /Duplicate itemId/);
  for (const itemId of [null, "", " ", false, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => withRows([{ itemId, "Hub loss": 0 }]), /itemId/);
  }
  for (const value of [null, undefined, "0", NaN, Infinity]) {
    assert.throws(() => withRows([{ itemId: 1, "Hub loss": value }]), /data.items\[0\].Hub loss/);
  }
  assert.throws(() => withRows([{ itemId: 1 }]), /Hub loss/);
  assert.throws(() => withRows([{ ...data.items[0], private: 5 }]), /private/);
  const overflow = JSON.stringify(histogram).replace("0.05", "1e999");
  assert.throws(() => readFigure(overflow), /JSON value at plot\.data\.items\[1\]\.Hub loss/);
  for (const property of ["", "itemId", null]) {
    assert.throws(() => validateFigure({ ...histogram, data: { ...data, property } }), /property/);
  }
});

test("keep empty, exact and zero-match ranges distinct", () => {
  for (const range of [[], [0, 0], [0.01, 0.02]]) {
    const result = validateFigure({ ...histogram, state: { range } });
    assert.deepEqual(result.state.range, range);
    assert.equal(result.data.items.length, 2);
  }
  for (const range of [null, 1, [0], [0, 1, 2], [1, 0], [0, "1"], [NaN, 1]]) {
    assert.throws(() => validateFigure({ ...histogram, state: { range } }), /state.range/);
  }
});

test("only allow fields and display values supported by the selected type", () => {
  const callback = {
    get title() {
      assert.fail("Getter ran during figure validation.");
    },
  };
  assert.throws(() => validateFigure({ ...histogram, layout: callback }), /JSON value/);
  for (const layout of [
    { colour: "url(example)" }, { xTickNumber: 0 }, { yTickNumber: 51 }, { grid: "yes" },
    { legend: true }, { xLabel: 1 }, { title: () => "chart" }, { margin: {} },
  ]) {
    assert.throws(() => validateFigure({ ...histogram, layout }), /layout/);
  }
  for (const layout of [
    { xRange: [1, 1] }, { yRange: [0, Infinity] }, { lineWidth: 1 }, { legendFormat: "1000f" },
    { legendTitle: {} }, { colourMap: [] }, { colourMap: ["#000000", "red"] },
    { colourMap: new Array(1) },
  ]) {
    assert.throws(() => validateFigure({ ...scatter, layout }), /layout/);
  }
  assert.throws(() => validateFigure({ ...bars, layout: { yLabel: "Count" } }), /yLabel/);
  assert.throws(() => validateFigure({ ...lines, layout: { lineWidth: 0 } }), /lineWidth/);
});

test("scatter allows a category measured on an axis and validates separate colour keys", () => {
  const items = [{ ...scatter.data.items[0], group: "A" }];
  const data = { ...scatter.data, cProperty: "group", items };
  validateFigure({ ...scatter, data, layout: {} });
  assert.throws(() => validateFigure({ ...scatter, data }), /numeric key/);
  assert.throws(() => validateFigure({ ...scatter, data: { ...data, items: scatter.data.items } }),
    /group/);
  assert.throws(() => validateFigure({ ...scatter, state: { range: [] } }), /range/);
});

test("category selections preserve key types and reject absent or repeated keys", () => {
  const data = { ...bars.data, items: [bars.data.items[0]] };
  validateFigure({ ...bars, data, state: { selectedKeys: [] } });
  for (const selectedKeys of ["7", ["7"], [7, 7], [null]]) {
    const state = { selectedKeys };
    assert.throws(() => validateFigure({ ...bars, data, state }), /selectedKeys/);
  }
});

test("rank correlations require distinct columns with variation and two or more cases", () => {
  const { items } = ranks.data;
  for (const change of [
    { inputProperties: [] }, { inputProperties: ["a", "a"] }, { outputProperty: "a" },
    { items: [items[0]] }, { items: items.slice(0, 2) }, { items: items.slice(1) },
    { items: items.map(row => ({ ...row, a: "1" })) },
  ]) {
    const data = { ...ranks.data, ...change };
    assert.throws(() => validateFigure({ ...ranks, data }), TypeError);
  }
});

test("profiles carry typed IDs, optional labels and colour keys, and finite x,y pairs", () => {
  const withSeries = series => validateFigure({ ...lines, data: { series } });
  assert.throws(() => withSeries([profile, profile]), /Duplicate itemId/);
  for (const change of [
    { cKey: false }, { label: 1 }, { data: [] }, { data: [{ x: 1 }] },
    { data: [{ x: null, y: 2 }] }, { data: [{ x: 1, y: 2, z: 3 }] },
  ]) {
    assert.throws(() => withSeries([{ ...profile, ...change }]), /LineSeries\/data\/series\/0\//);
  }
});
