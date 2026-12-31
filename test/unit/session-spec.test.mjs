// Check publication, sharing and saving without mounting a browser board.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, readSessionSpec } from "dbslice";

function createContext(t) {
  const context = new Context();
  let frames = 0;
  globalThis.requestAnimationFrame = () => ++frames;
  globalThis.cancelAnimationFrame = () => frames--;
  t.after(() => {
    context.dispose();
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
    assert.equal(frames, 0);
  });
  return context;
}

const items = [
  { itemId: 1, loss: 1, design: "A" },
  { itemId: "1", loss: 2, design: "B" },
  { itemId: 3, loss: 3, design: "A" },
];
const series = items.map(({ itemId, loss }) => ({ itemId, data: [{ x: 0, y: loss }] }));
const datasets = [{ id: "table", items, series }];
const filters = [{ id: "cases", datasetId: "table" }];
const histogram = {
  type: "MetaDataHistogram",
  data: { filterId: "cases", property: "loss" },
  state: { range: [2, 3] },
};
const bar = {
  type: "MetaDataBarChart",
  data: { filterId: "cases", property: "design" },
  state: { selectedKeys: ["A"] },
};
const lines = { type: "LineSeriesGL", data: { filterId: "cases" } };
const dashboard = { id: "dashboard", plots: [histogram, bar, lines] };

test("the saved session restores live selections, data references and dimensions", async t => {
  const context = createContext(t);
  const original = {
    datasets, filters, dimensions: [{ name: "time", value: 10 }], boards: [dashboard],
  };
  const [board] = await context.addSessionFromSpec(JSON.stringify(original));
  const filter = context.getFilter("cases");
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, [3]);
  assert.equal(board.boxes[2].component.data.series, context.getDataset("table").series);
  assert.deepEqual(board.toSpec(), dashboard);
  assert.deepEqual(context.toSpec(), readSessionSpec(original));
  assert.notEqual(board.specId, board.id);
  assert.equal(context.webgl.existingRenderer, null);

  filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [], brushing: false };
  filter.requestSetCategoricalFilter.state = { dimId: 0, value: "A", brushing: false };
  context.setDimension({ name: "time", dimensionState: { value: 0, brushing: true } });
  const saved = context.toSpec();
  assert.deepEqual(saved.boards[0].plots.map(plot => plot.state), [
    { range: [] }, { selectedKeys: [] }, undefined,
  ]);
  assert.deepEqual(saved.dimensions, [{ name: "time", value: 0 }]);
  assert.deepEqual(saved.boards[0].plots[2], lines);
  assert.deepEqual(saved.datasets, datasets);
  saved.datasets[0].items[0].loss = 99;
  assert.equal(context.toSpec().datasets[0].items[0].loss, 1);
  assert.deepEqual(histogram.state.range, [2, 3]);

  const reopened = new Context();
  await reopened.addSessionFromSpec(context.toSpec(), { embedded: true });
  assert.equal(reopened.getFilter("cases").itemIdsInFilter.state.itemIds.length, 3);
  assert.deepEqual(reopened.toSpec(), context.toSpec());
  reopened.dispose();
});

test("remounting a declaration preserves its live filter and reads the file once", async t => {
  const context = createContext(t);
  const file = { id: "table", url: "metadata.json" };
  const spec = { ...dashboard, datasets: [file], filters };
  let reads = 0;
  const options = {
    readAsset(url) {
      assert.equal(url, file.url);
      reads++;
      return { items, series };
    },
  };
  const board = await context.addBoardFromSpec(spec, options);
  assert.deepEqual(context.toSpec().datasets, [file]);
  const filter = context.getFilter("cases");
  filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [], brushing: false };
  filter.requestSetCategoricalFilter.state = { dimId: 0, value: "A", brushing: false };
  context.removeBoard(board);
  assert.equal(board.sessionAssets.signal.aborted, true);

  const replacement = await context.addBoardFromSpec(spec, options);
  assert.equal(reads, 1);
  assert.equal(context.getFilter("cases"), filter);
  assert.equal(filter.itemIdsInFilter.state.itemIds.length, 3);
  assert.deepEqual(replacement.toJson().plots[0].state.range, []);
  await assert.rejects(context.addBoardFromSpec(spec, options), /Duplicate board/);
  await assert.rejects(context.addSessionFromSpec({ datasets }, options), /Conflicting dataset/);
  assert.equal(reads, 1);
});

test("a private inline plot and a second named filter have independent selections", async t => {
  const context = createContext(t);
  const local = { ...histogram, data: { items, property: "loss" } };
  const board = await context.addBoardFromSpec({
    id: "controls", datasets, filters: [...filters, { id: "other", datasetId: "table" }],
    plots: [{ type: "PlotGroup", plots: [local, bar] }],
  });
  const [one, two] = board.boxes[0].boxes;
  one.component.bindFilterFromData();
  two.component.bindFilterFromData();
  assert.equal(one.component.filter.itemIdsInFilter.state.itemIds.length, 2);
  assert.equal(two.component.filter, context.getFilter("cases"));
  assert.equal(context.getFilter("other").itemIdsInFilter.state.itemIds.length, 3);
  assert.equal(context.metaData.datasets.length, 1);
  assert.equal(context.metaData.filters.length, 2);
  assert.deepEqual(board.toSpec().plots[0].plots, [local, bar]);
  one.component.filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [2, 2] };
  assert.deepEqual(board.toSpec().plots[0].plots[0].state.range, [2, 2]);
  assert.equal(two.component.filter.itemIdsInFilter.state.itemIds.length, 2);
});

test("invalid linked inputs leave the context and existing selections untouched", async t => {
  const context = createContext(t);
  await context.addSessionFromSpec({ datasets, filters });
  const before = context.toSpec();
  for (const [plot, error] of [
    [{ ...histogram, state: { range: [] } }, /Conflicting state/],
    [{ ...bar, state: { selectedKeys: ["missing"] } }, /Unknown category/],
    [{ ...bar, data: { filterId: "cases", property: "loss" }, state: {} }, /categorical/],
    [{ ...histogram, data: { filterId: "cases", property: "absent" } }, /finite number/],
    [{ ...lines, data: { filterId: "cases", series: [{ ...series[0], itemId: "3" }] } }, /itemId/],
    [{ type: "GLTFViewer", data: { url: "case.glb" } }, /readAsset/],
  ]) {
    await assert.rejects(context.addSessionFromSpec({
      filters: [{ id: "new", datasetId: "table" }],
      dimensions: [{ name: "time", value: 0 }],
      boards: [dashboard, { id: "other", plots: [plot] }],
    }), error);
    assert.deepEqual(context.toSpec(), before);
    assert.equal(context.webgl.boards.size, 0);
    assert.equal(context.getFilter("cases").itemIdsInFilter.state.itemIds.length, 3);
  }
});

test("cancellation and conflicting registrations cannot publish a pending board", async t => {
  const context = createContext(t);
  for (const action of ["abort", "race", "dispose"]) {
    const controller = new AbortController();
    const request = Promise.withResolvers();
    let signal;
    const pending = context.addBoardFromSpec({
      id: "board",
      datasets: [{ id: action, url: "table.json" }],
      plots: [],
    }, {
      signal: controller.signal,
      readAsset(url, current) {
        signal = current;
        return request.promise;
      },
    });
    if (action === "race") {
      await context.addSessionFromSpec({ datasets: [{ id: action, items }] });
    } else if (action === "abort") {
      controller.abort();
    } else {
      context.dispose();
    }
    assert.equal(signal.aborted, action !== "race");
    request.resolve(items);
    await assert.rejects(pending, action === "race" ? /Conflicting dataset/ : { name: "AbortError" });
    assert.equal(context.boards.length, 0);
    assert.equal(context.metaData.datasets.length, action === "race" ? 1 : 0);
  }
});

test("rebinding or removing a control keeps the original filter on the other plots", async t => {
  const context = createContext(t);
  const [board] = await context.addSessionFromSpec({
    datasets, filters: [...filters, { id: "other", datasetId: "table" }], boards: [dashboard],
  });
  board.boxes[0].component.bindFilter({ filterId: "other" });
  board.removeBox(board.boxes[1].id);
  const saved = context.toSpec();
  const [plot] = saved.boards[0].plots;
  assert.equal(plot.data.filterId, "other");
  assert.equal(plot.state, undefined);
  assert.deepEqual(saved.filters[0].state, [
    { property: "loss", range: [2, 3] },
    { property: "design", selectedKeys: ["A"] },
  ]);

  const reopened = new Context();
  await reopened.addSessionFromSpec(saved);
  assert.deepEqual(reopened.getFilter("cases").itemIdsInFilter.state.itemIds, [3]);
  assert.equal(reopened.getFilter("other").itemIdsInFilter.state.itemIds.length, 3);
  reopened.dispose();
});

test("an explicit empty category selection survives a late board", async t => {
  const context = createContext(t);
  await context.addBoardFromSpec({
    datasets, filters, id: "first", plots: [{ ...bar, state: { selectedKeys: [] } }],
  });
  const board = await context.addBoardFromSpec({ id: "second", plots: [bar] });
  assert.deepEqual(board.toSpec().plots[0].state, { selectedKeys: [] });
  assert.equal(context.getFilter("cases").itemIdsInFilter.state.itemIds.length, 3);
});

test("filter criteria and dashboard geometry are checked before publication", async t => {
  const context = createContext(t);
  for (const state of [
    [{ property: "loss", range: [1, 0] }],
    [{ property: "loss", range: [1, 2], selectedKeys: [1] }],
    [{ property: "loss", selectedKeys: [1] }],
    [{ property: "design", selectedKeys: ["C"] }],
    [{ property: "design", selectedKeys: [] }, { property: "design", selectedKeys: ["A"] }],
  ]) {
    await assert.rejects(context.addSessionFromSpec({ datasets, filters: [{ ...filters[0], state }] }));
  }
  await assert.rejects(context.addBoardFromSpec({
    datasets, filters, id: "board", plots: [{ ...bar, position: { width: 500 } }],
  }));
  assert.equal(context.metaData.datasets.length, 0);
});

test("saving a dashboard captures drag and resize independently of zoom", async t => {
  const context = createContext(t);
  const [board] = await context.addSessionFromSpec({ datasets, filters, boards: [dashboard] });
  const [box] = board.boxes;
  board.sharedState.transform = { x: 5, y: -10, k: 2 };
  Object.assign(box, { x: 105, y: 10, width: 800, height: 500 });
  box.setUntransformed();
  const { position } = board.toSpec().plots[0];
  assert.deepEqual(position, { x: 50, y: 10, width: 400, height: 250 });
  assert.deepEqual(board.toSpec().plots[1].position, board.boxes[1].untransformed);
});
