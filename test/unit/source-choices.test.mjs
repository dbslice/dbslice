// Match registered results without loading a plot or reading its files.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Dataset, validatePlot } from "dbslice";
import { Source, sourceData, sourceDimensionRange } from "../../src/core/model/Source.js";
import { sourcePlots, sourcePlotSpec } from "../../src/plot/getComponentFromType.js";

const items = [{ itemId: 0, region: "hub" }];
const series = [{ itemId: 0, data: [{ x: 0, y: 1 }] }];
const lines = ["LineSeries", "LineSeriesGL"];
const field = {
  id: "field",
  type: "triMesh",
  urlTemplate: "./${itemId}/${time}.tm3",
  dimensions: { time: { min: 2, max: 8, step: 1, offset: 1, multiplier: 10 } },
};
const snapshots = {
  ...field,
  urlTemplate: "./${itemId}/${time}_${station}.tm3",
  dimensions: { ...field.dimensions, station: { min: 0, max: 1, step: 1 } },
};

function types(source, dataset) {
  return sourcePlots(source, dataset).map(plot => plot.type);
}

test("physical controls span only reachable samples and start at the first file", async () => {
  const axis = { min: 1, max: 8, step: 2, multiplier: 2, offset: 1 };
  assert.deepEqual(sourceDimensionRange(axis), { min: -0.5, max: 2.5, step: 1, value: -0.5 });
  const single = { min: 0.3, max: 0.3, step: 0.1, multiplier: 0.1, offset: 3 };
  assert.deepEqual(sourceDimensionRange(single), { min: 0, max: 0, step: 1, value: 0 });

  const time = { min: -0.3, max: 0, step: 0.1, multiplier: -0.5, offset: 0.1 };
  const range = sourceDimensionRange(time);
  assert.deepEqual(range, { min: -0.1, max: 0.5, step: 0.2, value: 0.5 });
  const spec = { ...field, dimensions: { time } };
  assert.equal(sourceData(spec).dimensions.time, range.value);
  const source = new Source(spec, {
    dimensions: { time: "clock" },
    readAsset: url => url,
    loadData: ({ url }, readAsset) => readAsset(url),
  });
  for (const [value, file] of [[range.max, "-0.3"], [range.min, "0"]]) {
    const dimensions = [{ name: "clock", state: { value } }];
    assert.equal(await source.readItem({ itemId: 7, dimensions }), `./7/${file}.tm3`);
  }
});

test("a viewer binding can refer to live or pending controls and rejects unknown names", () => {
  const controls = new Map([
    ["station", { state: { value: 0 } }],
    ["timeA", { name: "timeA", value: -0.8 }],
  ]);
  const check = dimensions => Source.checkBinding(snapshots, {
    dimensions,
    getDimension: name => controls.get(name),
    loadData() {},
  });
  check({ time: "timeA", station: "station" });
  check({ time: "timeA", station: 0 });
  assert.throws(
    () => check({ time: "timeB", station: "station" }),
    /Unknown Context dimension "timeB"/
  );
});

test("single files preserve the transform in the declaration and need no case binding", () => {
  const csv = { url: "profile.csv", transform: "lineSeriesFromCsv", config: { xProperty: "span" } };
  const sources = [
    { id: "reference", type: "lineSeries", ...csv },
    { id: "model", type: "gltf", url: "model.glb" },
    { id: "mesh", type: "triMesh", url: "field.tm3" },
  ];
  const dataset = Dataset.fromSpec({ id: "study", items, sources });
  assert.deepEqual(types(undefined, dataset), []);
  assert.deepEqual(types(sources[0], dataset), lines);
  assert.deepEqual(types(sources[1], dataset), ["GLTFViewer"]);
  assert.deepEqual(types(sources[2], dataset), ["TriMesh3D"]);
  assert.deepEqual(sourceData(sources[0]), csv);
  for (const source of dataset.sources) {
    for (const definition of sourcePlots(source, dataset)) {
      validatePlot(definition, { data: sourceData(source) });
    }
  }
});

test("viewer groups reserve room only for the controls requested by the user", () => {
  const [viewer] = sourcePlots(field);
  const fixed = sourcePlotSpec(viewer, field, "cases");
  assert.equal(fixed.plots, undefined);
  assert.equal(fixed.ctrl.position, undefined);
  assert.equal(fixed.ctrl.layout.margin, undefined);

  const sliders = [{ dimensionName: "clock" }];
  const group = sourcePlotSpec(viewer, field, "cases", {
    bindings: { time: "clock" },
    sliders,
  });
  assert.deepEqual(group.plots, [{
    type: "DimensionSliders",
    position: { width: 224, height: 58 },
    data: { sliders },
  }]);
  assert.deepEqual(group.ctrl.position, { width: 166, height: 202 });
  assert.deepEqual(group.ctrl.layout.margin, { top: 4, right: 0, bottom: 0, left: 0 });
  assert.deepEqual(group.ctrl.data.dimensions, { time: "clock" });

  const pair = sourcePlotSpec(viewer, snapshots, "cases", {
    bindings: { time: "clock", station: "station" },
    sliders: [...sliders, { dimensionName: "station" }],
  });
  assert.deepEqual(pair.plots[0].position, { width: 224, height: 84 });
});

test("resident profiles, named results and generated viewers open without case reads", async t => {
  const sources = [
    { id: "memory", type: "lineSeries", data: { series } },
    { id: "cut", type: "lineSeries", derivedDataName: "slice" },
    {
      id: "loss",
      type: "lineSeries",
      urlTemplate: "./${itemId}.json",
      config: { cProperty: "region" },
    },
    { id: "model", type: "gltf", urlTemplate: "./${itemId}.glb" },
    field,
  ];
  const context = new Context();
  t.after(() => context.dispose());
  await context.addSessionFromSpec({
    datasets: [{ id: "study", items, series, sources }],
    filters: [{ id: "cases", datasetId: "study" }],
  });
  const dataset = context.getDataset("study");
  const snapshot = context.toSpec();
  const plots = [];
  const results = [undefined, ...dataset.sources];
  assert.deepEqual(results.map(source => types(source, dataset)), [
    lines, lines, lines, lines, ["GLTFViewer"], ["TriMesh3D"],
  ]);
  for (const source of results) {
    for (const definition of sourcePlots(source, dataset)) {
      plots.push(sourcePlotSpec(definition, source, "cases"));
    }
  }
  assert.deepEqual(context.toSpec(), snapshot);
  assert.deepEqual(sourceData(field), { sourceId: "field", dimensions: { time: -0.8 } });
  const readAsset = t.mock.fn();
  await context.addBoardFromSpec({ id: "explore", plots }, { readAsset });
  assert.equal(readAsset.mock.callCount(), 0);
});

test("unsupported catalogue entries have no choices even when the result type is familiar", () => {
  const sources = [
    { ...field, type: "lineSeries" },
    { ...field, config: {} },
    { ...field, urlTemplate: "fixed.tm3" },
    { ...field, urlTemplate: "./${itemId}/${other}.tm3" },
    { type: "lineSeries", urlTemplate: "./${itemId}.csv", config: { cProperty: "missing" } },
    { type: "gltf", url: "model.glb", dimensions: field.dimensions },
    { type: "gltf", url: "./${itemId}.glb" },
    { type: "tiles", url: "tiles.json" },
  ];
  for (const entry of sources) {
    const source = { id: "sample", ...entry };
    const dataset = Dataset.fromSpec({ id: "study", items, sources: [source] });
    assert.deepEqual(types(source, dataset), [], JSON.stringify(source));
  }
});
