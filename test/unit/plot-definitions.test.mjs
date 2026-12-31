// Check the public definition modules and the boundary between a complete
// declaration, a live board binding and a portable Markdown figure.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as dbslice from "dbslice";
import { HistogramRenderer } from "dbslice/renderers";
import { GLTFRenderer } from "dbslice/webgl";
import { readFigure, validateFigure } from "dbslice/figures";
import * as MetaDataHistogram from "dbslice/plot/MetaDataHistogram.js";
import * as GLTFViewer from "dbslice/plot/GLTFViewer.js";
import { validatePlot } from "dbslice/plot/validatePlot.js";
import { getComponentFromType } from "../../src/plot/getComponentFromType.js";
import { SvgPlotBase } from "../../src/plot/SvgPlotBase.js";
import { WebGLPlotBase } from "../../src/plot/WebGLPlotBase.js";

test("the registry and the public renderer entry points use the same plot definitions", () => {
  for (const [definition, surface, Base, Renderer] of [
    [MetaDataHistogram, "svg", SvgPlotBase, HistogramRenderer],
    [GLTFViewer, "webgl", WebGLPlotBase, GLTFRenderer],
  ]) {
    assert.equal(dbslice[definition.type], definition);
    assert.equal(Object.hasOwn(definition, definition.type), false);
    assert.equal(definition.surface, surface);
    assert.equal(definition.Component.componentType, definition.type);
    assert.equal(getComponentFromType(definition.type), definition.Component);
    assert.ok(definition.Component.prototype instanceof Base);
    assert.equal(definition.Renderer, Renderer);
    assert.equal(typeof Renderer.prototype.update, "function");
    assert.equal(typeof Renderer.prototype.destroy, "function");
    assert.deepEqual(Object.keys(definition.schema).sort(), ["data", "layout", "state"]);
    assert.deepEqual(JSON.parse(JSON.stringify(definition.schema)), definition.schema);
  }
});

const property = "Yp_hub";
const items = [{ itemId: 7, Yp_hub: 0 }, { itemId: "7", Yp_hub: 0.05 }];
const inline = { property, items };
const named = { property, filterId: "cases" };

test("histogram validation accepts a population or a filter, with an independent range", () => {
  for (const data of [inline, named]) {
    for (const range of [[], [0, 0], [0.02, 0.04]]) {
      const inputs = { data, layout: { xTickFormat: ".2f", reBin: true }, state: { range } };
      const before = structuredClone(inputs);
      assert.equal(validatePlot(MetaDataHistogram, inputs), inputs);
      assert.deepEqual(inputs, before);
    }
  }
  const rows = items.map(row => ({ ...row, lean: 0, label: "A" }));
  validatePlot(MetaDataHistogram, { data: { property, items: rows } });
  const board = new MetaDataHistogram.Component(validatePlot(MetaDataHistogram, { data: named }));
  assert.equal(board.toJson().data.filterId, "cases");
});

test("histogram declarations reject ambiguous sources, missing measurements and duplicate IDs", () => {
  for (const data of [{ property }, { ...inline, filterId: "cases" }]) {
    assert.throws(() => validatePlot(MetaDataHistogram, { data }), /items.*filterId/);
  }
  for (const data of [
    { ...named, property: "itemId" }, { ...named, property: "  " }, { ...named, filterId: "" },
    { property, items: [] }, { property, items: [items[0], items[0]] },
    { property, items: [{ itemId: "missing" }] }, { property, items: [{ itemId: 1, Yp_hub: "1" }] },
    { property, items: [{ itemId: 1, Yp_hub: Infinity }] },
  ]) {
    assert.throws(() => validatePlot(MetaDataHistogram, { data }), TypeError);
  }
  for (const itemId of [null, " ", 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    const data = { property, items: [{ itemId, Yp_hub: 1 }] };
    assert.throws(() => validatePlot(MetaDataHistogram, { data }), /itemId/);
  }
});

test("check schema fields before plot-specific relationships", () => {
  for (const range of [null, [0], [1, 0], [0, "1"], [NaN, 1], [0, 1, 2]]) {
    const inputs = { data: named, state: { range } };
    assert.throws(() => validatePlot(MetaDataHistogram, inputs), /range/);
  }
  for (const layout of [
    { xTickNumber: 0 }, { grid: 1 }, { xTickFormat: "bad" }, { yTickFormat: "1000000000f" },
    { fillOpacity: 2 }, { colour: "url(file)" }, { cameraSync: true }, { margin: { left: -1 } },
  ]) {
    assert.throws(() => validatePlot(MetaDataHistogram, { data: named, layout }), TypeError);
  }
  const definition = { ...MetaDataHistogram, validate: undefined };
  validatePlot(definition, { data: inline });
  assert.throws(() => validatePlot(definition, { data: named, state: { bad: true } }), /bad/);
});

test("a model declaration checks its camera against both explicit and default axes", () => {
  const data = { url: "/models/stator.gltf", itemId: 0 };
  validatePlot(GLTFViewer, { data });
  validatePlot(GLTFViewer, { data, layout: { cameraDirection: [-1, 0.5, 0.5], cameraUp: [0, 0, 1] } });
  for (const layout of [
    { cameraDirection: [0, 0] }, { cameraUp: [0, 0, 0] }, { cameraUp: [0, Infinity, 0] },
    { cameraDirection: [0, -1, 0] }, { cameraUp: [0, 0, 3] },
    { cameraDirection: [1, 1, 1], cameraUp: [2, 2, 2] }, { margin: { left: 1 } },
  ]) {
    assert.throws(() => validatePlot(GLTFViewer, { data, layout }), TypeError);
  }
  assert.throws(() => validatePlot(GLTFViewer, { data: { url: " " } }), /url/);
  assert.throws(() => validatePlot(GLTFViewer, { data, state: { range: [] } }), /range/);
  // A viewer waiting for its first load still mounts on a trusted board.
  assert.equal(new GLTFViewer.Component().modelRoot, null);
});

test("the shared validator rejects non-JSON inputs without invoking getters", () => {
  const cyclic = {};
  cyclic.self = cyclic;
  const accessor = { get title() { assert.fail("The getter ran."); } };
  for (const inputs of [
    null, {}, { data: null }, { data: named, layout: null }, { data: named, state: [] },
    { data: named, fetchData: {} }, { data: named, layout: accessor },
    { data: named, state: { range: Array(2) } }, { data: named, layout: { title: () => "" } },
    { data: named, state: cyclic }, { data: named, layout: Object.create({ title: "inherited" }) },
  ]) {
    assert.throws(() => validatePlot(MetaDataHistogram, inputs), TypeError);
  }
});

test("both pilots accept the published figures while the note retains its own restrictions", () => {
  const note = readFileSync("test/plot-tests/markdown/stator.md", "utf8");
  const figures = [...note.matchAll(/^`{3}dbslice\r?\n([\s\S]*?)^`{3}/gm)].map(m => readFigure(m[1]));
  for (const definition of [MetaDataHistogram, GLTFViewer]) {
    const { data, layout = {}, state = {} } = figures.find(f => f.type === definition.type);
    validatePlot(definition, { data, layout, state });
  }
  const common = { version: 1, id: "example" };
  assert.throws(() => validateFigure({ ...common, type: MetaDataHistogram.type, data: named }));
  const data = { url: "https://example.org/model.glb" };
  validatePlot(GLTFViewer, { data });
  assert.throws(() => validateFigure({ ...common, type: GLTFViewer.type, data }), /local GLB/);
});
