// Named resources are local to a context even when views share a WebGL manager.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Dataset, WebGLManager } from "dbslice";

function sample() {
  const dataset = new Dataset({
    data: [{ itemId: "A", loss: 0 }, { itemId: "B", loss: 1 }],
  });
  dataset.applyOptions();
  return dataset;
}

test("named filters share a selection only within their context and dataset", () => {
  const webgl = new WebGLManager();
  const left = new Context({ idPrefix: "left", webgl });
  const right = new Context({ idPrefix: "right", webgl });
  const dataset = sample();
  left.addDataset(dataset, "stator");
  right.addDataset(sample(), "stator");
  assert.equal(left.getDataset("stator"), dataset);

  const filter = left.getOrCreateFilter("cases", "stator");
  const other = right.getOrCreateFilter("cases", "stator");
  const local = left.getOrCreateFilter("local", "stator");
  assert.equal(left.getFilter("cases"), filter);
  assert.equal(left.getOrCreateFilter("cases", "stator"), filter);
  filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [0, 0], brushing: false };
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, ["A"]);
  assert.deepEqual(other.itemIdsInFilter.state.itemIds, ["A", "B"]);
  assert.deepEqual(local.itemIdsInFilter.state.itemIds, ["A", "B"]);

  left.addDataset(sample(), "another");
  assert.throws(() => left.getOrCreateFilter("cases", "another"), /already belongs/);
  assert.throws(() => left.getOrCreateFilter("cases", "unknown"), /Unknown dataset/);
  assert.throws(() => left.getOrCreateFilter(undefined, "stator"), /filter ID/);
  left.dispose();
  assert.equal(right.getFilter("cases"), other);
  right.dispose();
  assert.equal(webgl.disposed, false);
  assert.equal(webgl.existingRenderer, null);
  webgl.dispose();
});

test("generated IDs skip explicit IDs and registrations cannot silently change", () => {
  const context = new Context();
  const dataset = context.addDataset(sample(), "dataset-0");
  const filter = context.addFilter(dataset.createFilter(), "filter-0");
  assert.equal(context.addDataset(dataset), dataset);
  assert.equal(context.addFilter(filter, "filter-0"), filter);
  assert.equal(context.addDataset(sample()).id, "dataset-1");
  assert.equal(context.createNewFilter({ datasetId: dataset.id }).id, "filter-1");
  assert.throws(() => context.addDataset(sample(), dataset.id), /Duplicate dataset/);
  assert.throws(() => context.addFilter(dataset.createFilter(), filter.id), /Duplicate filter/);
  assert.throws(() => context.addDataset(dataset, "renamed"), /already registered/);
  assert.throws(() => context.addFilter(filter, "renamed"), /already registered/);
  assert.throws(() => context.addDataset(sample(), " "), /dataset ID/);
  assert.throws(() => new Context({ idPrefix: "two words" }), /idPrefix/);
  assert.equal(context.metaData.datasets.length, 2);
  assert.equal(context.metaData.filters.length, 2);
  context.dispose();
});

test("disposing a context clears its state and commands without allocating WebGL", () => {
  const context = new Context();
  const { state, events, services } = context.sharedState;
  context.addDataset(sample(), "stator");
  context.getOrCreateFilter("cases", "stator");
  context.createDimension({ name: "time", value: 0 });
  context.saveToDerivedData({ name: "profiles", itemId: "A", data: [1] });
  assert.throws(() => context.addBoard({ boxes: [{}] }), /Box instances/);
  assert.equal(context.boards.length, 0);
  context.dispose();
  context.dispose();
  events.dimensions.create.state = { name: "time", value: 1 };
  for (const items of [state.datasets, state.filters, state.dimensions, state.derivedData]) {
    assert.deepEqual(items, []);
  }
  assert.equal(context.webgl.disposed, true);
  assert.equal(services.existingRenderer, null);
  assert.throws(() => services.renderer, /disposed/);
  assert.throws(() => context.addBoard(), /disposed/);
  assert.throws(() => context.addDataset(sample()), /disposed/);
  assert.throws(() => context.getOrCreateFilter("cases", "stator"), /disposed/);
});
