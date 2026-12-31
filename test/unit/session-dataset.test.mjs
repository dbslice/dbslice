// Check case identity, source descriptions and the host boundary for session tables.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { prepareDataset, validateDatasetSpec } from "../../src/core/composition/sessionDataset.js";

const items = [
  { itemId: 1, angle: 5, region: "hub" },
  { itemId: "1", angle: 9, region: "tip" },
];
const series = [{ itemId: "1", data: [{ x: 0, y: 2 }, { x: 3, y: 4 }] }];
const inline = { id: "study", items, series };
const external = { id: "study", url: "./metadata.json" };

test("the saved declaration, live rows and source catalogue are independent", async t => {
  const sources = [
    {
      id: "loss", type: "lineSeries", urlTemplate: "./${itemId}/loss.json",
      transform: "lineSeriesFromLines", config: { cProperty: "region" },
    },
    {
      id: "mach", type: "triMesh", urlTemplate: "./${itemId}/mach_${time}.tm3",
      dimensions: { time: { min: 0, max: 500, step: 1 } },
    },
  ];
  const declaration = { ...inline, sources };
  const before = structuredClone(declaration);
  const readAsset = t.mock.fn();
  assert.equal(validateDatasetSpec(declaration), declaration);
  const dataset = await prepareDataset(declaration, { readAsset });
  assert.equal(readAsset.mock.callCount(), 0);
  assert.deepEqual(dataset.continuousProperties, ["angle"]);
  assert.deepEqual(dataset.categoricalProperties, ["region"]);
  assert.deepEqual(dataset.continuousExtents.angle, [5, 9]);
  assert.deepEqual(dataset.categoricalUniqueValues.region, ["hub", "tip"]);
  const filter = dataset.createFilter();
  assert.equal(filter.datasetId, "study");
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, [1, "1"]);
  dataset.series[0].data[0].x = 10;
  dataset.data[0].angle = 10;
  dataset.sources[1].dimensions.time.min = 10;
  assert.deepEqual(dataset.spec, before);
  assert.deepEqual(declaration, before);
});

test("a host can supply an array, a table with profiles or traditional metadata", async () => {
  const signal = new AbortController().signal;
  for (const table of [items, { items, series }, JSON.stringify({ data: items })]) {
    const dataset = await prepareDataset(external, {
      signal,
      readAsset(url, received) {
        assert.equal(url, external.url);
        assert.equal(received, signal);
        return table;
      },
    });
    assert.deepEqual(dataset.spec, external);
    assert.deepEqual(dataset.data, items);
    assert.deepEqual(dataset.series, table.series);
    assert.notEqual(dataset.data, items);
  }

  const file = readFileSync(new URL("../metaData.json", import.meta.url), "utf8");
  const metadata = JSON.parse(file);
  const dataset = await prepareDataset(external, { readAsset: () => file });
  assert.deepEqual(dataset.categoricalProperties, metadata.header.categoricalProperties);
  assert.deepEqual(dataset.continuousProperties, metadata.header.continuousProperties);
  const header = { metaDataProperties: ["region"], dataProperties: ["angle"] };
  const spec = { ...external, categoricalProperties: ["region", "angle"] };
  const override = await prepareDataset(spec, { readAsset: () => ({ header, data: items }) });
  assert.deepEqual(override.categoricalProperties, ["region", "angle"]);
  assert.deepEqual(override.continuousProperties, ["angle"]);
  assert.deepEqual(override.categoricalUniqueValues.angle, [5, 9]);
  const filter = override.createFilter();
  filter.requestSetCategoricalFilter.state = { dimId: 1, value: 9 };
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, ["1"]);
});

test("invalid declarations fail before an asset read", async t => {
  const source = { id: "geometry", type: "gltf", url: "./model.glb" };
  const readAsset = t.mock.fn();
  for (const change of [
    { id: "" }, { url: " " }, { items }, { series }, { fetchData: {} },
    { continuousProperties: ["angle", "angle"] }, { categoricalProperties: ["constructor"] },
    { sources: [source, source] }, { sources: [{ ...source, type: "unknown" }] },
    { sources: [{ ...source, urlTemplate: "other" }] }, { sources: [{ ...source, config: [] }] },
    { sources: [{ ...source, dimensions: { time: { min: 0, max: 2, step: 0 } } }] },
    { sources: [{ ...source, dimensions: { time: { min: 2, max: 1, step: 1 } } }] },
    { sources: [{ ...source, dimensions: { time: { min: 0, max: 2, step: Infinity } } }] },
    { sources: [{ ...source, dimensions: { time: { min: 0, max: 2 } } }] },
  ]) {
    await assert.rejects(prepareDataset({ ...external, ...change }, { readAsset }), TypeError);
  }
  assert.equal(readAsset.mock.callCount(), 0);
});

test("inline and loaded tables reject duplicate case IDs and unmatched profiles", async () => {
  for (const table of [
    { items: [] }, { items: [items[0], items[0]] }, { items: [{}] },
    { items: [{ itemId: 1.5 }] }, { items: [{ itemId: " " }] }, { items: [{ itemId: 2 ** 53 }] },
    { items: [{ itemId: "x", constructor: "unsafe" }] },
    { items: [{ itemId: "x", angle: null }] }, { items: [{ itemId: "x", angle: Infinity }] },
    { items: [items[0], { ...items[1], angle: "9" }] },
    { items: [items[0], { ...items[1], region: 1 }] },
    { items: [items[0], { itemId: 2, angle: 5 }] },
    { items, series: [{ itemId: "1", data: [{ x: 0 }] }] },
    { items: [items[0]], series }, { items, series: [series[0], series[0]] },
  ]) {
    assert.throws(() => validateDatasetSpec({ id: "study", ...table }), TypeError);
    await assert.rejects(prepareDataset(external, { readAsset: () => table }), TypeError);
  }
  assert.throws(() => validateDatasetSpec({ ...inline, categoricalProperties: ["missing"] }));
  assert.throws(() => validateDatasetSpec({ ...inline, continuousProperties: ["region"] }));
  for (const table of [
    { items, unexpected: true }, { data: items, header: { dataProperties: ["missing"] } },
    { get items() { assert.fail("Getter ran"); } },
  ]) {
    await assert.rejects(prepareDataset(external, { readAsset: () => table }), TypeError);
  }
});

test("reads are explicit and cancellation discards a late response", async t => {
  await assert.rejects(prepareDataset(external), /readAsset/);
  const controller = new AbortController();
  const readAsset = t.mock.fn(() => {
    controller.abort();
    return items;
  });
  const options = { readAsset, signal: controller.signal };
  await assert.rejects(prepareDataset(external, options), { name: "AbortError" });
  await assert.rejects(prepareDataset(external, options), { name: "AbortError" });
  assert.equal(readAsset.mock.callCount(), 1);
});
