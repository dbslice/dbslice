// Check that SVG and WebGL profiles keep their samples, membership and highlights
// together across preparation, filter edits and reopening.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Context } from "../../src/core/Context.js";
import { Dataset } from "../../src/core/model/Dataset.js";
import {
  initLineSelection, lineColourDomain, selectedLineSeries,
} from "../../src/plot/LineSeries.js";
import * as LineSeries from "../../src/plot/LineSeries.js";
import * as LineSeriesGL from "../../src/plot/LineSeriesGL.js";
import { validatePlot } from "../../src/plot/validatePlot.js";

const items = [{ itemId: 7, x: 0 }, { itemId: "7", x: 1 }];

function table(id, y) {
  const series = items.map(({ itemId, x }) => ({ itemId, data: [{ x, y }] }));
  return Dataset.fromSpec({ id, items, series });
}

function population() {
  const a = table("A", 10);
  const b = table("B", 11);
  const filters = { first: a.createFilter(), next: a.createFilter(), other: b.createFilter() };
  for (const [id, filter] of Object.entries(filters)) {
    filter.id = id;
  }
  return {
    filters: Object.values(filters),
    getFilter: id => filters[id],
    getDataset: id => [a, b].find(dataset => dataset.id === id),
  };
}

async function openLines(t, spec) {
  const context = new Context();
  t.after(() => context.dispose());
  const [board] = await context.addSessionFromSpec(spec);
  const [box] = board.boxes;
  const plot = box.component;
  plot.requestUpdate = () => {};
  initLineSelection(plot);
  return { context, box, plot, filter: context.getFilter("cases") };
}

for (const definition of [LineSeries, LineSeriesGL]) {
  test(`${definition.type} can pin the displayed profiles during a deferred brush`, () => {
    const resources = population();
    const inputs = { data: { filterId: "first" }, layout: { updateDuringBrushing: false } };
    const plot = new definition.Component(definition.prepareInputs(inputs, resources));
    const state = { filters: resources.filters, datasets: [resources.getDataset("A")] };
    plot.sharedStateByAncestorId = { context: { state } };
    plot.requestUpdate = () => {};
    initLineSelection(plot);
    const filter = plot.filter;
    filter.itemIdsInFilter.state = { itemIds: ["7"], brushing: false };
    filter.itemIdsInFilter.state = { itemIds: [7], brushing: true };
    assert.deepEqual(selectedLineSeries(plot).map(row => row.itemId), ["7"]);
    plot.itemSelection.select({ itemIds: plot.itemSelection.itemIds });
    filter.itemIdsInFilter.state = { itemIds: [7], brushing: false };
    assert.deepEqual(plot.toSpec().data.itemIds, ["7"]);
    plot.itemSelection.select({ filter });
    assert.deepEqual(plot.itemSelection.itemIds, [7]);
    plot.remove();
  });

  test(`${definition.type} pins typed resident cases and resumes the live filter`, async t => {
    const series = items.map(({ itemId, x }) => ({ itemId, cKey: x, data: [{ x, y: 5 }] }));
    const session = {
      datasets: [{ id: "A", items, series }, { id: "B", items, series }],
      filters: [{ id: "cases", datasetId: "A" }, { id: "other", datasetId: "B" }],
      boards: [{ id: "lines", plots: [{ type: definition.type, data: { filterId: "cases" } }] }],
    };
    const { context, box, plot, filter } = await openLines(t, session);
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [1, 1], brushing: true };
    assert.deepEqual(plot.itemSelection.itemIds, ["7"]);
    assert.throws(() => box.fetchDataByItemIds({ itemIds: [8] }), /itemId/);
    assert.equal(plot.filter, filter);
    box.fetchDataByItemIds({ itemIds: plot.itemSelection.itemIds });
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [0, 0], brushing: false };
    assert.equal(filter.itemIdsInFilter.observers.length, 0);
    assert.equal(plot.highlightFilter, filter);
    assert.deepEqual(selectedLineSeries(plot), [series[1]]);
    assert.deepEqual(lineColourDomain(plot), [0, 1]);
    assert.deepEqual(plot.data.series, series);
    const saved = context.toSpec();
    const [line] = saved.boards[0].plots;
    assert.deepEqual(line.data, { datasetId: "A", itemIds: ["7"] });
    assert.equal(line.layout.filterId, "cases");

    const reopened = await openLines(t, saved);
    const selection = reopened.plot.itemSelection;
    assert.equal(reopened.plot.filter, null);
    assert.equal(reopened.plot.highlightFilter, reopened.filter);
    assert.deepEqual(selectedLineSeries(reopened.plot), [series[1]]);
    assert.throws(() => reopened.box.fetchDataByFilter({ filterId: "other" }), /Cannot bind/);
    reopened.box.fetchDataByFilter({ filterId: selection.followFilterId });
    assert.deepEqual(selectedLineSeries(reopened.plot), [series[0]]);
    assert.deepEqual(reopened.plot.toSpec().data, { filterId: "cases" });
    reopened.box.fetchDataByItemIds({ itemIds: [] });
    const empty = await openLines(t, reopened.context.toSpec());
    assert.deepEqual(empty.plot.itemSelection.itemIds, []);
    assert.deepEqual(selectedLineSeries(empty.plot), []);
    assert.deepEqual(lineColourDomain(empty.plot), [0, 1]);
  });

  test(`${definition.type} resumes the original filter after reopening a pin with separate hover`, async t => {
    const series = items.map(({ itemId, x }) => ({ itemId, data: [{ x, y: 5 }] }));
    const filters = ["cases", "hover"].map(id => ({ id, datasetId: "A" }));
    const line = { type: definition.type, data: { filterId: "cases" }, layout: { filterId: "hover" } };
    const { context, box, plot, filter } = await openLines(t, {
      datasets: [{ id: "A", items, series }],
      filters,
      boards: [{ id: "lines", plots: [line] }],
    });
    box.fetchDataByItemIds({ itemIds: plot.itemSelection.itemIds });
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [1, 1] };

    const reopened = await openLines(t, context.toSpec());
    const selection = reopened.plot.itemSelection;
    assert.deepEqual(selection.itemIds, [7, "7"]);
    assert.equal(reopened.plot.filter, null);
    assert.equal(selection.followFilterId, "cases");
    reopened.box.fetchDataByFilter({ filterId: selection.followFilterId });
    assert.deepEqual(selection.itemIds, ["7"]);
    assert.equal(reopened.plot.highlightFilter.id, "hover");
    assert.deepEqual(reopened.plot.toSpec(), line);
  });

  test(`${definition.type} checks resident pins and retains authored series`, () => {
    const resources = population();
    const series = [{ itemId: 7, data: [{ x: 0, y: 55 }] }];
    const pin = { datasetId: "A", itemIds: [7] };
    const inputs = { data: { ...pin, series } };
    validatePlot(definition, inputs);
    const prepared = definition.prepareInputs(inputs, resources);
    assert.deepEqual(new definition.Component(prepared).toSpec().data, inputs.data);
    for (const data of [
      { datasetId: "A" }, { itemIds: [] }, { ...pin, filterId: "first" },
      { ...pin, maxItems: 1 }, { ...pin, itemIds: [7, 7] },
    ]) {
      assert.throws(() => validatePlot(definition, { data }), TypeError);
    }
    const prepare = data => definition.prepareInputs({ data }, resources);
    assert.throws(() => prepare({ ...pin, itemIds: [8] }), /itemId/);
    assert.throws(() => prepare({ ...pin, datasetId: "missing" }), /dataset/);
  });

  test(`${definition.type} refuses a different dataset with overlapping case IDs`, () => {
    const resources = population();
    const [first, next, other] = resources.filters;
    next.requestSetContinuousFilterRange.state = { dimId: 0, range: [1, 1] };
    function open(inputs) {
      validatePlot(definition, inputs);
      const prepared = definition.prepareInputs(inputs, resources);
      const plot = new definition.Component(prepared);
      const state = { filters: resources.filters, datasets: [resources.getDataset("A")] };
      plot.sharedStateByAncestorId = { context: { state } };
      plot.requestUpdate = () => {};
      initLineSelection(plot);
      return plot;
    }
    const inputs = { data: { filterId: "first" }, layout: { filterId: "first" } };
    const original = structuredClone(inputs);
    const plot = open(inputs);
    assert.deepEqual(inputs, original);
    assert.equal(plot.data.series, resources.getDataset("A").series);
    assert.equal(plot.canBindFilter(other), false);
    assert.throws(() => plot.bindFilter({ filterId: "other" }), /Cannot bind/);
    assert.equal(plot.filter, first);
    assert.equal(first.itemIdsInFilter.observers.length, 1);
    assert.equal(other.itemIdsInFilter.observers.length, 0);
    assert.equal(plot.canBindFilter(next), true);
    plot.bindFilter({ filterId: "next" });
    assert.equal(plot.highlightFilter, first);
    assert.equal(plot.itemSelection.followFilterId, "next");
    assert.deepEqual(plot.itemSelection.itemIds, ["7"]);
    plot.itemSelection.select({ itemIds: plot.itemSelection.itemIds });
    assert.equal(plot.itemSelection.followFilterId, "next");
    assert.equal(plot.highlightFilter, first);
    plot.itemSelection.select({ filter: next });
    assert.equal(plot.highlightFilter, first);
    const selected = selectedLineSeries(plot);
    assert.deepEqual(selected, [{ itemId: "7", data: [{ x: 1, y: 10 }] }]);
    const { type, ...saved } = plot.toSpec();
    assert.equal(type, definition.type);
    assert.deepEqual(saved, { data: { filterId: "next" }, layout: { filterId: "first" } });
    plot.remove();

    const reopened = open(saved);
    assert.equal(reopened.filter, next);
    assert.equal(reopened.highlightFilter, first);
    assert.deepEqual(selectedLineSeries(reopened), selected);
    reopened.remove();
    assert.equal(first.highlightItemIds.observers.length, 0);
    assert.equal(next.itemIdsInFilter.observers.length, 0);
  });

  test(`${definition.type} checks all supplied profiles and retains inline samples`, () => {
    const resources = population();
    const data = { filterId: "first" };
    const prepare = inputs => definition.prepareInputs(inputs, resources);
    const unresolved = { data };
    assert.equal(definition.prepareInputs(unresolved), unresolved);
    assert.throws(() => prepare({ data: { filterId: "missing" } }), /Unknown filter/);
    const dataset = resources.getDataset("A");
    const series = [{ itemId: 7, data: [{ x: 0, y: 55 }] }];
    const inputs = { data: { ...data, series } };
    const prepared = prepare(inputs);
    assert.equal(prepared.data.series, series);
    const saved = new definition.Component(prepared).toSpec();
    assert.deepEqual(saved, { type: definition.type, ...inputs });
    saved.data.series[0].data[0].y = 99;
    assert.equal(series[0].data[0].y, 55);

    dataset.series = undefined;
    assert.throws(() => prepare({ data }), /Missing series/);
    const invalid = [{ itemId: 8, data: [{ x: 1, y: 0 }] }];
    assert.throws(() => prepare({ data: { ...data, series: invalid } }), /itemId/);
    const raw = new Dataset({ data: items });
    raw.id = "A";
    raw.series = [{ itemId: 7, data: [{ x: 0, y: NaN }] }];
    resources.getDataset = () => raw;
    assert.throws(() => prepare({ data }), /data.series/);
  });
}

test("an SVG average checks the resolved profiles before opening", () => {
  const resources = population();
  resources.getDataset("A").series[0].data.push({ x: 1, y: 10 });
  const inputs = { data: { filterId: "first" }, layout: { yAxisMean: true } };
  validatePlot(LineSeries, inputs);
  assert.throws(() => LineSeries.prepareInputs(inputs, resources), /sample count/);
});
