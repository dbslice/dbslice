// Check publication, sharing and saving without mounting a browser board.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Dataset, readSessionSpec } from "dbslice";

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

test("reading, saving and reusing a table never rebuild its live data", async t => {
  const context = createContext(t);
  const bounds = t.mock.method(Dataset.prototype, "getUniqueValuesAndExtents");
  const spec = readSessionSpec({ datasets, filters, boards: [dashboard] });
  assert.equal(bounds.mock.callCount(), 0);

  const [board] = await context.addSessionFromSpec(spec);
  const dataset = context.getDataset("table");
  assert.equal(bounds.mock.callCount(), 1);
  const saved = context.toSpec();
  assert.deepEqual(saved, spec);
  board.remove();
  await context.addSessionFromSpec(saved);
  assert.equal(context.getDataset("table"), dataset);
  assert.equal(bounds.mock.callCount(), 1);

  // Checking a saved declaration still catches a malformed programmatic table.
  context.addDataset(new Dataset({ data: [items[0], items[0]] }), "invalid");
  assert.throws(() => context.toSpec(), /Duplicate itemId/);
});

test("an unrelated board needs no dataset or filter lookup", async t => {
  const context = createContext(t);
  await context.addSessionFromSpec({ datasets, filters });
  const getDataset = t.mock.method(context, "getDataset");
  const getFilter = t.mock.method(context, "getFilter");
  await context.addBoardFromSpec({ id: "unlinked", plots: [] });
  assert.equal(getDataset.mock.callCount(), 0);
  assert.equal(getFilter.mock.callCount(), 0);
});

test("bad declarations fail before a host read, including references to live filters", async t => {
  const context = createContext(t);
  await context.addSessionFromSpec({ datasets, filters });
  const readAsset = t.mock.fn();
  const other = { id: "other", url: "other.json" };
  for (const invalid of [
    { filters: [{ id: "cases", datasetId: other.id }] },
    { boards: [{ id: "bad", plots: [{ ...histogram, state: { range: [3, 1] } }] }] },
    { datasets: [other, { id: "bad", items: [items[0], items[0]] }] },
  ]) {
    await assert.rejects(context.addSessionFromSpec({ datasets: [other], ...invalid }, { readAsset }));
  }
  assert.equal(readAsset.mock.callCount(), 0);
  assert.equal(context.getDataset(other.id), undefined);
});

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

test("discarding an unmounted tree never looks up its provisional IDs in the host", async t => {
  const context = createContext(t);
  const lookup = t.mock.fn();
  globalThis.document = { getElementById: lookup };
  t.after(() => { delete globalThis.document; });
  const nested = { id: "group", plots: [{ type: "PlotGroup", plots: [bar] }] };
  await assert.rejects(context.addSessionFromSpec({
    datasets, filters, boards: [nested, {
      id: "invalid", plots: [{ ...bar, state: { selectedKeys: ["missing"] } }],
    }],
  }), /Unknown category/);
  assert.equal(context.boards.length, 0);
  const [board] = await context.addSessionFromSpec({ datasets, filters, boards: [nested] });
  const components = board.getAllBoxes.map(box => box.component);
  board.remove();
  assert.ok(components.every(plot => plot.removed));
  assert.equal(lookup.mock.callCount(), 0);
});

test("disposal between nested plots cancels preparation before another lookup", async t => {
  const context = createContext(t);
  await context.addSessionFromSpec({ datasets, filters });
  const pending = context.addBoardFromSpec({
    id: "group", plots: [{ type: "PlotGroup", plots: [histogram, bar] }],
  });
  context.dispose();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(context.boards.length, 0);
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

test("another section can claim a board or filter ID while a dataset loads", async t => {
  const context = createContext(t);
  await context.addSessionFromSpec({ datasets });
  const request = Promise.withResolvers();
  const extra = { id: "delayed", url: "delayed.json" };
  const pending = context.addSessionFromSpec({
    datasets: [extra], filters, boards: [dashboard],
  }, { readAsset: () => request.promise });
  const winner = context.getOrCreateFilter("cases", "table");
  request.resolve(items);
  await assert.rejects(pending, /Duplicate filter/);
  assert.equal(context.getFilter("cases"), winner);
  assert.equal(context.getDataset("delayed"), undefined);

  const next = Promise.withResolvers();
  const later = context.addSessionFromSpec({
    datasets: [extra], filters: [{ id: "new", datasetId: "delayed" }],
    dimensions: [{ name: "station", value: 5 }],
    boards: [{ id: "first", plots: [] }, dashboard],
  }, { readAsset: () => next.promise });
  const existing = await context.addBoardFromSpec({ id: dashboard.id, plots: [] });
  const before = context.toSpec();
  next.resolve(items);
  await assert.rejects(later, /Duplicate board/);
  assert.deepEqual(context.toSpec(), before);
  assert.deepEqual([...context.webgl.boards], [existing]);
  assert.equal(winner.getSelection("loss", "range"), undefined);
});

test("a concurrent load of the same URL cannot replace the winning table", async t => {
  const context = createContext(t);
  const file = { id: "table", url: "metadata.json" };
  const request = Promise.withResolvers();
  const pending = context.addBoardFromSpec({
    datasets: [file], filters, id: "late", plots: [histogram],
  }, { readAsset: () => request.promise });
  await context.addSessionFromSpec({ datasets: [file] }, { readAsset: () => items });
  const winner = context.getDataset(file.id);
  request.resolve([items[0]]);
  await assert.rejects(pending, /Conflicting dataset/);
  assert.equal(context.getDataset(file.id), winner);
  assert.deepEqual(winner.data, items);
  assert.equal(context.getFilter("cases"), undefined);
  assert.equal(context.boards.length, 0);
});

test("a late registration failure releases new boards and keeps existing state", async t => {
  const context = createContext(t);
  const existing = await context.addBoardFromSpec({ id: "first", plots: [] });
  const before = context.toSpec();
  const hostTable = Dataset.fromSpec({ id: "host", items });
  const register = context.webgl.register.bind(context.webgl);
  const attempted = [];
  t.mock.method(context.webgl, "register", board => {
    attempted.push(board);
    register(board);
    if (board.specId === dashboard.id) {
      // An abort listener may register unrelated data during cleanup.
      board.sessionAssets.signal.addEventListener("abort", () => context.addDataset(hostTable));
    }
    if (board.specId === "last") {
      throw new Error("Registration failed");
    }
  });
  await assert.rejects(context.addSessionFromSpec({
    datasets, filters, dimensions: [{ name: "time", value: 0 }],
    boards: [dashboard, { id: "last", plots: [] }],
  }), /Registration failed/);
  assert.deepEqual(context.toSpec(), { ...before, datasets: [hostTable.toSpec()] });
  assert.equal(context.getDataset("host"), hostTable);
  assert.deepEqual([...context.webgl.boards], [existing]);
  assert.equal(attempted.length, 2);
  assert.ok(attempted.every(b => b.removed && b.sessionAssets.signal.aborted));
});

test("rejecting a resource removes only the unannounced additions", async t => {
  const context = createContext(t);
  await context.addSessionFromSpec({ datasets, filters });
  const before = context.toSpec();
  const created = context.createDimension.bind(context);
  t.mock.method(context, "createDimension", dimension => {
    created(dimension);
    throw new Error("Dimension rejected");
  });
  await assert.rejects(context.addSessionFromSpec({
    datasets: [{ id: "more", items }],
    filters: [{ id: "new", datasetId: "more" }],
    dimensions: [{ name: "time", value: 5 }],
    boards: [dashboard],
  }), /Dimension rejected/);
  assert.deepEqual(context.toSpec(), before);
  assert.equal(context.webgl.boards.size, 0);
});

test("selection listeners see all new registrations and failures stay local", async t => {
  const context = createContext(t);
  await context.addSessionFromSpec({ datasets, filters });
  const notices = [];
  const failure = new Error("Selection listener failed");
  const errors = t.mock.method(console, "error", () => {});
  const selection = context.getFilter("cases").itemIdsInFilter;
  selection.subscribe(() => { throw failure; });
  selection.subscribe(() => notices.push({
    boards: context.boards.map(board => board.specId),
    filter: context.getFilter("other"),
    dimensions: context.toSpec().dimensions,
  }));
  const dimensions = [{ name: "time", value: 0 }];
  const boards = [{ id: "first", plots: [histogram] }, { id: "last", plots: [] }];
  await context.addSessionFromSpec({
    filters: [{ id: "other", datasetId: "table" }], dimensions, boards,
  });
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(errors.mock.calls[0].arguments[1], failure);
  assert.deepEqual(notices, [{
    boards: ["first", "last"], filter: context.getFilter("other"), dimensions,
  }]);
  assert.equal(context.webgl.boards.size, 2);
});

test("closing the context in a selection listener stops restoration and removes every board", async t => {
  const context = createContext(t);
  await context.addSessionFromSpec({ datasets, filters });
  const filter = context.getFilter("cases");
  let board;
  filter.itemIdsInFilter.subscribe(() => {
    [board] = context.boards;
    context.dispose();
  });
  await assert.rejects(context.addBoardFromSpec(dashboard), { name: "AbortError" });
  assert.equal(filter.getSelection("design", "selectedKeys"), undefined);
  assert.equal(board.removed, true);
  assert.equal(board.sessionAssets.signal.aborted, true);
  assert.equal(context.boards.length, 0);
  assert.equal(context.webgl.boards.size, 0);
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

test("a group refuses an incompatible dataset before changing any child", async t => {
  const context = createContext(t);
  const board = await context.addBoardFromSpec({
    id: "group",
    datasets: [...datasets, { id: "second", items, series }],
    filters: [...filters, { id: "other", datasetId: "second" }],
    plots: [{ type: "PlotGroup", plots: [histogram, lines] }],
  });
  const group = board.boxes[0];
  const saved = context.toSpec();
  assert.equal(group.canSelectFilter(context.getFilter("other")), false);
  assert.throws(() => group.fetchDataByFilter({ filterId: "other" }), /Cannot bind/);
  assert.deepEqual(context.toSpec(), saved);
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

test("a filter remembers explicit clears when its last controls have been removed", async t => {
  const context = createContext(t);
  const [board] = await context.addSessionFromSpec({ datasets, filters, boards: [dashboard] });
  const filter = context.getFilter("cases");
  filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [] };
  filter.requestSetCategoricalFilter.state = { dimId: 0, selectedKeys: [] };
  board.removeBox(board.boxes[0].id);
  board.removeBox(board.boxes[0].id);
  const saved = context.toSpec();
  assert.deepEqual(saved.filters[0].state, [
    { property: "loss", range: [] },
    { property: "design", selectedKeys: [] },
  ]);

  const next = new Context();
  await next.addSessionFromSpec(saved);
  const late = await next.addBoardFromSpec({ id: "late", plots: [histogram, bar] });
  assert.equal(next.getFilter("cases").itemIdsInFilter.state.itemIds.length, 3);
  assert.deepEqual(late.toSpec().plots.map(plot => plot.state), [
    { range: [] }, { selectedKeys: [] },
  ]);
  assert.deepEqual(next.toSpec().filters, filters);
  next.dispose();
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
