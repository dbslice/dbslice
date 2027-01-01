// Follow named profile sources from declaration through selection and saving.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Dataset, LineSeries, readSessionSpec, Source } from "dbslice";
import { lineColourDomain } from "../../src/plot/LineSeries.js";

const items = [
  { itemId: 7, label: "Numeric", region: "hub" },
  { itemId: "7", label: "String", region: "tip" },
  { itemId: "A/B", label: "Path", region: "tip" },
];
const source = {
  id: "loss", type: "lineSeries", urlTemplate: "./${itemId}/${itemId}.json",
  transform: "lineSeriesFromLines", config: { cProperty: "region" },
};
const data = { filterId: "cases", sourceId: "loss" };
const pinned = { datasetId: "study", sourceId: "loss", itemIds: ["A/B", "7", 7] };
const samples = [{ x: 0, y: 1 }, { x: 1, y: 4 }];
const memory = {
  id: "loss", type: "lineSeries",
  data: { series: items.map(({ itemId, region }) => ({ itemId, cKey: region, data: samples })) },
};

function session(binding = data, result = source) {
  return {
    datasets: [{ id: "study", items, sources: [result] }],
    filters: [{ id: "cases", datasetId: "study" }],
    boards: [{ id: "profiles", plots: [{ type: "LineSeries", data: binding }] }],
  };
}

function createContext(t) {
  const context = new Context();
  t.after(() => context.dispose());
  return context;
}

// Drive each pending request explicitly without a drawing surface.
function bind(board) {
  const plot = board.boxes[0].component;
  plot.requestUpdate = () => {};
  plot.initBindings();
  return plot;
}

test("two readers can select different profiles from the same resident source", async t => {
  const result = new Source(memory);
  const plot = new LineSeries.Component({ source: result });
  t.after(() => plot.remove());
  plot.initBindings();
  const [first, second] = await Promise.all([
    result.read({ itemIds: ["7", 7, "A/B"], maxItems: 2 }), result.read({ itemIds: [] }),
  ]);
  assert.deepEqual(first.series.map(profile => profile.itemId), ["7", 7]);
  assert.deepEqual(second.series, []);
  await assert.rejects(result.read({ signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data, memory.data);
});

test("named resident profiles follow the brush and retain the full colour domain and declaration", async t => {
  const context = createContext(t);
  const spec = session(data, memory);
  const [board] = await context.addSessionFromSpec(spec);
  const plot = bind(board);
  assert.ok(plot.source instanceof Source);
  assert.equal(plot.fetchData, null);
  assert.equal(await plot.getData(), true);
  const changes = plot.filter.itemIdsInFilter;
  for (const itemIds of [["7"], [], [7, "A/B"]]) {
    changes.state = { itemIds, brushing: true };
    assert.equal(await plot.getData(), true);
    assert.deepEqual(plot.data.series.map(row => row.itemId), itemIds);
    assert.deepEqual(lineColourDomain(plot), ["hub", "tip"]);
  }
  assert.deepEqual(context.toSpec(), readSessionSpec(spec));
});

test("a source can override the default brushing policy for file reads", async t => {
  const readAsset = t.mock.fn(() => samples);
  const [board] = await createContext(t).addSessionFromSpec(
    session(data, { ...source, updateDuringBrushing: true }), { readAsset },
  );
  const plot = bind(board);
  await plot.getData();
  plot.filter.itemIdsInFilter.state = { itemIds: [7], brushing: true };
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data.series.map(row => row.itemId), [7]);
  assert.equal(readAsset.mock.callCount(), 4);
});

test("inline source declarations reject mixed origins, duplicate and unknown cases", async t => {
  const row = memory.data.series[0];
  for (const fields of [
    { urlTemplate: "case/${itemId}" }, { transform: "lineSeriesFromCsv" }, { derivedDataName: "cut" },
    { updateDuringBrushing: "yes" }, { data: { series: [row, row] } },
    { data: { series: [{ ...row, itemId: "missing" }] } },
  ]) {
    assert.throws(() => readSessionSpec(session(data, { ...memory, ...fields })), TypeError);
    assert.throws(() => new Source({ ...memory, ...fields }, { dataset: new Dataset({ data: items }) }), TypeError);
  }
  const spec = session(data, memory);
  spec.datasets = [{ id: "study", url: "study.json", sources: [memory] }];
  await assert.rejects(createContext(t).addSessionFromSpec(spec, {
    readAsset: () => items.slice(1),
  }), /Unknown itemId/);
});

test("live mesh cuts follow typed cases, clear removed profiles and reopen without old samples", async t => {
  const context = createContext(t);
  const spec = session(data, {
    id: "loss", type: "lineSeries", derivedDataName: "cut",
    transform: "lineSeriesFromDerivedData", config: { joinSegments: true },
  });
  const [board] = await context.addSessionFromSpec(spec);
  const plot = bind(board);
  const store = plot.derivedDataStore;
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data.series, []);
  for (const itemId of ["7", 7]) {
    context.saveToDerivedData({ name: "cut", itemId, data: [[[1, 4], [0, 1]]] });
  }
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data.series.map(row => row.itemId), [7, "7"]);
  plot.filter.itemIdsInFilter.state = { itemIds: [7], brushing: true };
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data.series, [{ itemId: 7, label: "7", data: samples }]);
  assert.throws(() => plot.bindDerivedData({ name: "other" }), /named source/);
  assert.equal(plot.derivedDataStore, store);
  context.saveToDerivedData({ name: "cut", itemId: 7, data: [] });
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data.series, []);
  const saved = context.toSpec();
  assert.deepEqual(saved, readSessionSpec(spec));
  context.removeBoard(board.id);
  assert.equal(store.newData.observers.length, 0);
  const [reopened] = await createContext(t).addSessionFromSpec(saved);
  const copy = bind(reopened);
  assert.equal(await copy.getData(), true);
  assert.deepEqual(copy.data.series, []);
});

test("profile references and exclusive membership are checked before reading a table", async t => {
  const context = createContext(t);
  const readAsset = t.mock.fn();
  for (const binding of [
    { sourceId: "loss" }, { ...data, series: [{ itemId: 7, data: samples }] },
    { ...data, datasetId: "study" },
    { ...data, ...pinned }, { ...pinned, datasetId: "wrong" }, { ...pinned, itemIds: ["unknown"] },
    { ...pinned, itemIds: [7, 7] }, { ...data, maxItems: -1 }, { filterId: "cases", itemIds: [] },
  ]) {
    assert.throws(() => readSessionSpec(session(binding)), TypeError);
  }
  const spec = session({ ...data, sourceId: "missing" });
  spec.datasets = [{ id: "study", url: "study.json" }, { id: "other", items, sources: [source] }];
  await assert.rejects(context.addSessionFromSpec(spec, { readAsset }), /Unknown source.*missing.*study/);
  assert.equal(readAsset.mock.callCount(), 0);
});

test("a source must supply a supported per-case transform and an authorised reader", async t => {
  const context = createContext(t);
  const readAsset = t.mock.fn();
  await assert.rejects(context.addSessionFromSpec(session()), /readAsset/);
  for (const [fields, error] of [
    [{ type: "triMesh" }, /lineSeries/],
    [{ transform: "triMeshFromComponents" }, /transform/],
    [{ transform: "unknown" }, /transform/],
    [{ urlTemplate: "one.json" }, /itemId/],
    [{ urlTemplate: "${itemId}/${time}.json" }, /urlTemplate/],
    [{ config: { cProperty: "missing" } }, /colour property/],
    [{ config: { itemLabels: ["spoof"] } }, /config/],
  ]) {
    const spec = session(data, { ...source, ...fields });
    await assert.rejects(context.addSessionFromSpec(spec, { readAsset }), error);
  }
  assert.equal(readAsset.mock.callCount(), 0);
  assert.equal(context.boards.length, 0);
  assert.equal(context.getDataset("study"), undefined);
});

test("pinned profiles retain typed order, labels and the dataset colour domain", async t => {
  const context = createContext(t);
  t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network request"));
  const readAsset = t.mock.fn(() => new TextEncoder().encode(JSON.stringify(samples)));
  const spec = session({ ...pinned, maxItems: 2 });
  const [board] = await context.addSessionFromSpec(spec, { readAsset });
  const plot = bind(board);
  assert.equal(readAsset.mock.callCount(), 0);
  assert.equal(await plot.getData(), true);
  assert.deepEqual(readAsset.mock.calls.map(call => call.arguments[0]), [
    "./A%2FB/A%2FB.json", "./7/7.json",
  ]);
  assert.deepEqual(plot.data.series.map(({ itemId, label, cKey }) => [itemId, label, cKey]), [
    ["A/B", "Path", "tip"], ["7", "String", "tip"],
  ]);
  assert.deepEqual(lineColourDomain(plot), ["hub", "tip"]);
  assert.deepEqual(context.toSpec(), readSessionSpec(spec));
});

test("case edits keep the source dataset and save an explicit empty selection", async t => {
  const context = createContext(t);
  const spec = session();
  spec.datasets.push({ id: "other", items, sources: [{ ...source, urlTemplate: "other/${itemId}" }] });
  spec.filters.push({ id: "second", datasetId: "study" }, { id: "foreign", datasetId: "other" });
  const readAsset = t.mock.fn(() => JSON.stringify(samples));
  const [board] = await context.addSessionFromSpec(spec, { readAsset });
  const plot = bind(board);
  const box = board.boxes[0];
  assert.throws(() => box.fetchDataByFilter({ filterId: "foreign" }), /Cannot bind/);
  assert.throws(() => box.fetchDataByItemIds({ itemIds: ["unknown"] }), /itemId/);
  assert.equal(plot.filter.id, "cases");
  box.fetchDataByFilter({ filterId: "second" });
  box.fetchDataByItemIds({ itemIds: [] });
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data.series, []);
  const saved = context.toSpec();
  const [line] = saved.boards[0].plots;
  assert.deepEqual(line.data, { ...pinned, itemIds: [] });
  assert.equal(line.layout.filterId, "second");

  const [reopened] = await createContext(t).addSessionFromSpec(saved, { readAsset });
  const copy = bind(reopened);
  assert.equal(copy.highlightFilter.id, "second");
  assert.equal(await copy.getData(), true);
  assert.equal(readAsset.mock.callCount(), 0);
  reopened.boxes[0].fetchDataByFilter({ filterId: "cases" });
  assert.equal(await copy.getData(), true);
  assert.deepEqual(copy.data.series.map(entry => entry.itemId), [7, "7", "A/B"]);
  assert.deepEqual(copy.toSpec().data, data);
});

test("a later board can request CSV from a programmatically registered dataset", async t => {
  const context = createContext(t);
  const csv = {
    ...source, transform: "lineSeriesFromCsv", urlTemplate: "${itemId}.csv",
    config: { xProperty: "station", yProperty: "loss", skipFirstLine: true },
  };
  const dataset = new Dataset({ data: items, sources: [csv] });
  context.addDataset(dataset, "study");
  const spec = session({ ...pinned, itemIds: [7] }).boards[0];
  const board = await context.addBoardFromSpec(spec, {
    readAsset: () => "header\nloss,station\n10,1\n12,2",
  });
  const plot = bind(board);
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data.series[0].data, [{ x: 1, y: 10 }, { x: 2, y: 12 }]);
  assert.deepEqual(context.toSpec().datasets[0].sources, [csv]);
  assert.throws(() => new Dataset({ sources: [csv, csv] }), /Duplicate source/);
});

test("invalid samples and inconsistent means are rejected and can be retried", async t => {
  const spec = session({ ...pinned, itemIds: ["7", "A/B"] });
  spec.boards[0].plots[0].layout = { yAxisMean: true };
  let response = [{ x: 1, y: NaN }];
  const [board] = await createContext(t).addSessionFromSpec(spec, {
    readAsset: url => url.includes("A%2FB") ? response : samples,
  });
  const plot = bind(board);
  assert.equal(await plot.getData(), false);
  assert.match(plot.fetchError.message, /data.series/);
  response = samples.slice(0, 1);
  assert.equal(await plot.getData(), false);
  assert.match(plot.fetchError.message, /sample count/);
  response = samples;
  assert.equal(await plot.getData(), true);
  assert.equal(plot.fetchError, null);
});

test("only committed filters request samples and late reads cannot replace the selection", async t => {
  const context = createContext(t);
  const pending = [];
  const [board] = await context.addSessionFromSpec(session({ ...data, maxItems: 1 }), {
    readAsset(url, signal) {
      const deferred = Promise.withResolvers();
      pending.push({ url, signal, ...deferred });
      return deferred.promise;
    },
  });
  const plot = bind(board);
  const previous = plot.getData();
  const changes = plot.filter.itemIdsInFilter;
  changes.state = { itemIds: ["7"], brushing: true };
  assert.equal(plot.fetchDataNow, false);
  changes.state = { itemIds: ["A/B"], brushing: false };
  const current = plot.getData();
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve(samples);
  assert.equal(await current, true);
  pending[0].resolve([]);
  assert.equal(await previous, false);
  assert.equal(plot.data.series[0].itemId, "A/B");
  assert.deepEqual(plot.toSpec().data, { ...data, maxItems: 1 });

  changes.state = { itemIds: ["7"], brushing: false };
  const last = plot.getData();
  context.removeBoard(board.id);
  assert.equal(pending[2].signal.aborted, true);
  pending[2].resolve(samples);
  assert.equal(await last, false);
});
