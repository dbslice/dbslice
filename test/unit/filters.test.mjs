// Check range ownership and population changes through the same observable commands
// that the metadata plots issue.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Dataset } from "../../build/dbslice.js";

test("prepared filter criteria are detached and give priority to later live changes", () => {
  const dataset = Dataset.fromSpec({ id: "table", items: [
    { itemId: 1, x: 1, group: "A" },
    { itemId: 2, x: 2, group: "B" },
  ] });
  const filter = dataset.createFilter();
  filter.id = "cases";
  const state = [
    { property: "x", range: [1, 1] },
    { property: "group", selectedKeys: ["B"] },
  ];
  const restore = filter.prepareState(state);
  assert.deepEqual(filter.toSpec(), { id: "cases", datasetId: "table" });
  state[1].selectedKeys.length = 0;
  filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [] };
  restore();
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, [2]);
  const saved = filter.toSpec();
  assert.deepEqual(saved.state, [
    { property: "x", range: [] },
    { property: "group", selectedKeys: ["B"] },
  ]);
  saved.state[1].selectedKeys.pop();
  assert.deepEqual(filter.getSelection("group", "selectedKeys"), ["B"]);
});

test("restoring a selection isolates failed listeners and publishes matching labels", async t => {
  const dataset = makeDataset();
  dataset.setLabelstoIds();
  const filter = dataset.createFilter();
  const selection = filter.itemIdsInFilter;
  const errors = t.mock.method(console, "error", () => {});
  const removed = t.mock.fn();
  const late = t.mock.fn();
  const seen = [];
  selection.subscribe(() => {
    selection.unsubscribeById(peer);
    selection.subscribe(late);
    throw new Error("broken listener");
  });
  const peer = selection.subscribe(removed);
  selection.subscribe(async () => { throw new Error("rejected listener"); });
  selection.subscribe(({ itemIds }) => seen.push([itemIds, filter.labelsInFilter]));

  const restore = filter.prepareState([{ property: "x", range: [1, 1] }]);
  restore();
  assert.deepEqual(seen, [[["b"], ["b"]]]);
  assert.equal(removed.mock.callCount(), 0);
  assert.equal(late.mock.callCount(), 0);
  await Promise.resolve();
  assert.deepEqual(errors.mock.calls.map(call => call.arguments[1].message), [
    "broken listener", "rejected listener",
  ]);
});

test("disposal during a selection notification stops the remaining opening criteria", () => {
  const filter = makeDataset().createFilter();
  const lifetime = new AbortController();
  filter.itemIdsInFilter.subscribe(() => lifetime.abort());
  const restore = filter.prepareState([
    { property: "x", range: [1, 1] },
    { property: "model", selectedKeys: ["baseline"] },
  ]);
  assert.throws(() => restore(lifetime.signal), { name: "AbortError" });
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, ["b"]);
  assert.equal(filter.getSelection("model", "selectedKeys"), undefined);
});

test("a newer selection made by a listener supersedes the notification in progress", () => {
  const dataset = makeDataset();
  dataset.setLabelstoIds();
  const filter = dataset.createFilter();
  const seen = [];
  filter.itemIdsInFilter.subscribe(({ itemIds }) => {
    if (itemIds.includes("b")) {
      filter.requestSetCategoricalFilter.state = { dimId: 0, value: "baseline" };
    }
  });
  filter.itemIdsInFilter.subscribe(({ itemIds }) => seen.push(itemIds));
  filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [0, 1] };
  assert.deepEqual(seen, [["a"]]);
  assert.deepEqual(filter.labelsInFilter, ["a"]);
});

test("an active range includes its endpoints and excludes missing measurements", () => {
  const dataset = new Dataset({
    data: [
      { itemId: "zero", x: 0 },
      { itemId: "missing", x: null },
      { itemId: "one", x: 1 },
    ],
    continuousProperties: ["x"],
  });
  dataset.applyOptions();
  const filter = dataset.createFilter();
  const select = filter.requestSetContinuousFilterRange;
  select.state = { dimId: 0, range: [-0.1, 0.1], brushing: false };
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, ["zero"]);
  select.state = { dimId: 0, range: [0, 1], brushing: false };
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds.slice().sort(), ["one", "zero"]);
  select.state = { dimId: 0, range: [], brushing: false };
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds.slice().sort(), ["missing", "one", "zero"]);
});

test("rounding a measured value onto a brush endpoint changes exactly one case", () => {
  const fixture = new URL("../fixtures/hub-loss-29.json", import.meta.url);
  const { items, property } = JSON.parse(readFileSync(fixture, "utf8"));
  function selectedIds(data) {
    const dataset = new Dataset({ data, continuousProperties: [property] });
    dataset.applyOptions();
    const filter = dataset.createFilter();
    filter.requestSetContinuousFilterRange.state = {
      dimId: 0,
      range: [0.03307509, 0.040],
      brushing: false,
    };
    return filter.itemIdsInFilter.state.itemIds;
  }

  // Only run_194 sits on this threshold at eight decimal places.
  const original = items.map((row) => {
    return row.itemId === "run_194" ? { ...row, Yp_hub: 0.033075085970883364 } : row;
  });
  const roundedIds = selectedIds(items);
  const originalIds = selectedIds(original);
  assert.equal(roundedIds.length, 7);
  assert.equal(originalIds.length, 6);
  assert.deepEqual(roundedIds.filter((id) => id !== "run_194"), originalIds);
});

function makeDataset() {
  const dataset = new Dataset({
    categoricalProperties: ["model"],
    continuousProperties: ["x", "y"],
    data: [
      { itemId: "a", model: "baseline", x: 0, y: 3 },
      { itemId: "b", model: "revised", x: 1, y: 2 },
      { itemId: "c", model: "baseline", x: 2, y: 1 },
    ],
  });
  dataset.applyOptions();
  return dataset;
}

test("retained rows determine generated IDs, labels, categories and bounds", () => {
  const dataset = new Dataset({
    data: [
      { group: "control", model: "A", x: 20 },
      { group: "study", model: "C", x: 4 },
      { group: "study", model: "B", x: 0 },
    ],
    metaDataFilter: true,
    metaDataFilterKey: "group",
    metaDataFilterValue: "study",
    generateItemIds: true,
    setLabelstoItemIds: true,
    generateLabelsFromMetaData: ["model", "x"],
  });
  dataset.applyOptions();
  const filter = dataset.createFilter();

  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, ["item0000", "item0001"]);
  assert.deepEqual(dataset.data.map((row) => row.label), ["C; 4", "B; 0"]);
  assert.deepEqual(filter.categoricalProperties, ["group", "model"]);
  assert.deepEqual(filter.categoricalUniqueValues.model, ["C", "B"]);
  assert.deepEqual(filter.continuousExtents.x, [0, 4]);
});

test("each filter owns its bounds and snapshots the selected interval", () => {
  const dataset = makeDataset();
  const first = dataset.createFilter();
  const second = dataset.createFilter();
  const range = [0, 1];
  first.requestSetContinuousFilterRange.state = { dimId: 0, range, brushing: true };

  assert.equal(first.itemIdsInFilter.state.brushing, true);
  assert.deepEqual([...first.itemIdsInFilter.state.itemIds].sort(), ["a", "b"]);
  range[1] = 2;
  assert.deepEqual(first.continuousFilterSelectedRanges[0], [0, 1]);
  assert.notEqual(first.continuousExtents.x, dataset.continuousExtents.x);
  assert.notEqual(first.continuousExtents.x, second.continuousExtents.x);
  assert.deepEqual(first.continuousExtents.x, [0, 2]);
  assert.deepEqual(dataset.continuousExtents.x, [0, 2]);
  assert.deepEqual(second.continuousExtents.x, [0, 2]);
  assert.deepEqual(second.continuousFilterSelectedRanges, []);
  assert.deepEqual(second.itemIdsInFilter.state.itemIds, ["a", "b", "c"]);
});

test("clearing one range preserves other dimensions and categorical selections", () => {
  const filter = makeDataset().createFilter();
  const changes = [];
  filter.itemIdsInFilter.subscribe(({ itemIds, brushing }) => {
    changes.push({ itemIds: [...itemIds].sort(), brushing });
  });
  filter.requestSetCategoricalFilter.state = { dimId: 0, value: "baseline", brushing: false };
  const select = filter.requestSetContinuousFilterRange;
  select.state = { dimId: 1, range: [2, 3], brushing: false };
  select.state = { dimId: 0, range: [1, 2], brushing: true };
  select.state = { dimId: 0, range: [1, 2], brushing: false };
  select.state = { dimId: 0, range: [], brushing: false };
  select.state = { dimId: 1, range: [], brushing: false };

  assert.deepEqual(changes, [
    { itemIds: ["a", "c"], brushing: false },
    { itemIds: ["a"], brushing: false },
    { itemIds: [], brushing: true },
    { itemIds: [], brushing: false },
    { itemIds: ["a"], brushing: false },
    { itemIds: ["a", "c"], brushing: false },
  ]);
});
