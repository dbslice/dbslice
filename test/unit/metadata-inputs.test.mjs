// Check metadata choices and plot preparation independently of the session reader.
//
// The original declaration must survive private dimension creation, selection
// changes and saving, including distinctions between numeric and string keys.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Dataset } from "../../src/core/model/Dataset.js";
import { metadataChoices } from "../../src/plot/filterPlots.js";
import * as Histogram from "../../src/plot/MetaDataHistogram.js";
import * as Bars from "../../src/plot/MetaDataBarChart.js";
import * as Buttons from "../../src/plot/MetaDataButtons.js";
import * as Scatter from "../../src/plot/MetaDataScatter.js";
import * as Rank from "../../src/plot/MetaDataRankCorrBarChart.js";
import * as Table from "../../src/plot/MetaDataTable.js";
import { validatePlot } from "../../src/plot/validatePlot.js";

const items = Object.freeze([
  Object.freeze({ itemId: 1, x: 0, y: 2, group: 7, note: "Reference case" }),
  Object.freeze({ itemId: "1", x: 1, y: 3, group: "7" }),
]);

test("menu roles use all cases, exclude constant rank inputs and accept numeric colours", () => {
  const dataset = Dataset.fromSpec({
    id: "study",
    items: [
      { itemId: 1, x: 2, y: 3, fixed: 42, tag: "A" },
      { itemId: 2, x: 4, y: 5, fixed: 42, tag: "B" },
    ],
  });
  const filter = dataset.createFilter();
  filter.prepareState([{ property: "x", range: [8, 9] }])();
  const choices = metadataChoices(dataset, filter);
  assert.deepEqual(choices.find(entry => entry.definition === Table).fields, []);
  const rank = choices.find(entry => entry.definition === Rank);
  const scatter = choices.find(entry => entry.definition === Scatter);
  assert.deepEqual(rank.fields.map(field => field.options), [["x", "y"], ["x", "y"]]);
  const colour = scatter.fields.find(field => field.name === "cProperty");
  assert.equal(colour.required, false);
  assert.deepEqual(colour.options, ["tag", "x", "y", "fixed"]);
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, []);

  const single = Dataset.fromSpec({ id: "one", items: [dataset.data[0]] });
  assert.ok(!metadataChoices(single).some(entry => entry.definition === Rank));
});

test("private dimensions only cover the requested fields and keep sparse rows intact", () => {
  for (const [definition, fields, continuous, categorical] of [
    [Histogram, { property: "x" }, ["x"], []],
    [Bars, { property: "group" }, [], ["group"]],
    [Buttons, { property: "group" }, [], ["group"]],
    [Scatter, { xProperty: "x", yProperty: "y", cProperty: "group" }, ["x", "y"], []],
    [Scatter, { xProperty: "x", yProperty: "x" }, ["x"], []],
    [Rank, { inputProperties: ["x"], outputProperty: "y" }, ["x", "y"], []],
    [Table, {}, [], []],
  ]) {
    const data = Object.freeze({ items, ...fields });
    const layout = Object.freeze({ title: "Study" });
    const inputs = Object.freeze({ data, layout });
    validatePlot(definition, inputs);
    assert.equal(definition.prepareInputs(inputs), inputs);
    const prepared = definition.prepareInputs(inputs, {});
    const plot = new definition.Component(prepared);
    assert.equal(plot.filter, plot.inlineFilter);
    assert.deepEqual(plot.filter.continuousProperties, continuous);
    assert.deepEqual(plot.filter.categoricalProperties, categorical);
    const spec = plot.toSpec();
    assert.deepEqual(spec, { type: definition.type, ...inputs });
    spec.data.items[0].x = 5;
    assert.equal(plot.toSpec().data.items[0].x, 0);
    plot.remove();
  }
});

test("the bar chart restores typed keys and distinguishes explicit clears from missing state", () => {
  const data = { items, property: "group" };
  const inputs = { data, state: { selectedKeys: ["7"] } };
  const plot = new Bars.Component(Bars.prepareInputs(inputs, {}));
  const filter = plot.filter;
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, [1, "1"]);
  assert.deepEqual(plot.toSpec(), { type: Bars.type, ...inputs });
  plot.requestUpdate = () => {};
  plot.initBindings();
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, ["1"]);
  for (const selectedKeys of [[7], []]) {
    filter.requestSetCategoricalFilter.state = { dimId: 0, selectedKeys };
    assert.deepEqual(Bars.filterSelection(plot.toSpec()), { property: "group", selectedKeys });
  }
  assert.deepEqual(inputs.state, { selectedKeys: ["7"] });
  assert.equal(Bars.filterSelection({ data }), undefined);
  assert.equal(Bars.filterSelection({ data, state: { range: [1, 2] } }), undefined);
  assert.deepEqual(Histogram.filterSelection({ data, state: { range: [] } }), {
    property: "group", range: [],
  });
  plot.remove();
  assert.equal(filter.itemIdsInFilter.observers.length, 0);
});

test("linked metadata uses the full dataset and checks dimensions independently of the menu", () => {
  const dataset = Dataset.fromSpec({
    id: "study",
    items,
    continuousProperties: ["x", "y"],
  });
  const filter = dataset.createFilter();
  filter.id = "cases";
  filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [9, 10] };
  const resources = { getFilter: () => filter, getDataset: () => dataset };
  const linked = (definition, fields, layout) =>
    definition.prepareInputs({ data: { filterId: filter.id, ...fields }, layout }, resources);
  const coords = { xProperty: "x", yProperty: "y", cProperty: "x" };
  assert.equal(linked(Scatter, coords).filter, filter);
  assert.equal(linked(Table, {}).filter, filter);
  assert.equal(linked(Rank, { inputProperties: ["x"], outputProperty: "y" }).filter, filter);
  assert.throws(() => linked(Scatter, coords, { groupBy: ["note"] }), /note/);
  assert.throws(() => linked(Bars, { property: "x" }), /categorical property/);
  assert.deepEqual(filter.itemIdsInFilter.state.itemIds, []);
  assert.equal(filter.itemIdsInFilter.observers.length, 0);
});

test("replacing a metadata property drops the previous opening state on export", () => {
  const dataset = Dataset.fromSpec({ id: "study", items, continuousProperties: ["x", "y"] });
  const filter = dataset.createFilter();
  filter.id = "cases";
  const resources = { getFilter: () => filter, getDataset: () => dataset };
  const inputs = {
    data: { property: "x", filterId: filter.id },
    state: { range: [1, 2] },
  };
  const plot = new Histogram.Component(Histogram.prepareInputs(inputs, resources));
  plot.data = { property: "y", filterId: filter.id };
  assert.deepEqual(plot.toSpec(), { type: Histogram.type, data: plot.data });
  assert.equal(plot.canBindFilter({ continuousProperties: ["x"] }), false);
  assert.equal(plot.canBindFilter(filter), true);
  plot.remove();
});
