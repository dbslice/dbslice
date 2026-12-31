// Check that SVG and WebGL profiles keep their samples, membership and highlights
// together across preparation, filter edits and reopening.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Dataset } from "../../src/core/model/Dataset.js";
import { initLineSelection, selectedLineSeries } from "../../src/plot/ItemSelection.js";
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

for (const definition of [LineSeries, LineSeriesGL]) {
  test(`${definition.type} refuses a different dataset with overlapping case IDs`, () => {
    const resources = population();
    const [first, next, other] = resources.filters;
    next.requestSetContinuousFilterRange.state = { dimId: 0, range: [1, 1] };
    function open(inputs) {
      validatePlot(definition, inputs);
      const prepared = definition.prepareInputs(inputs, resources);
      const plot = new definition.Component(prepared);
      plot.sharedStateByAncestorId = { context: { state: { filters: resources.filters } } };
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
