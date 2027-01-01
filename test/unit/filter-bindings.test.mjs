// Exercise metadata bindings through the plot lifecycle without drawing SVG.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Filter } from "../../src/core/model/Filter.js";
import { filterPlots } from "../../src/plot/filterPlots.js";
import { getComponentFromType } from "../../src/plot/getComponentFromType.js";

function makeFilter(id) {
  const filter = new Filter({ data: [] });
  filter.id = id;
  return filter;
}

function makePlot(type, filters, inputs) {
  const PlotClass = getComponentFromType(type);
  const plot = new PlotClass(inputs);
  plot.sharedStateByAncestorId = { context: { state: { filters } } };
  plot.createPlotArea = () => {};
  plot.updateHeader = () => {};
  plot.updatePlotAreaSize = () => {};
  plot.setLasts = () => {};
  plot.updateContent = () => {};
  return plot;
}

test("each metadata plot follows replaced and cleared inline input IDs", async () => {
  const filters = [makeFilter("first"), makeFilter("second")];
  for (const { definition: { type } } of filterPlots) {
    const plot = makePlot(type, filters, { data: { filterId: "first" } });
    const ready = plot.make();
    assert.equal(plot.filter, filters[0], type);
    await ready;
    plot.data = { filterId: "second" };
    await plot.update();
    assert.equal(plot.filter, filters[1], type);
    assert.equal(plot.fetchError, null, type);
    plot.data = {};
    await plot.update();
    assert.equal(plot.filter, null, type);
    assert.equal(plot.subscriptions.length, 0, type);
    plot.remove();
  }
});

test("a deferred plot ignores previews even when another update is pending", async t => {
  const filter = makeFilter("cases");
  for (const { definition: { type } } of filterPlots) {
    const plot = makePlot(type, [filter], {
      data: { filterId: filter.id }, layout: { updateDuringBrushing: false },
    });
    const redraw = t.mock.method(plot, "requestUpdate", () => {});
    const draw = t.mock.method(plot, "updateContent");
    await plot.make();
    filter.itemIdsInFilter.state = { itemIds: [1], brushing: true };
    await plot.update();
    assert.equal(redraw.mock.callCount(), 0, type);
    assert.equal(draw.mock.callCount(), 1, type);
    filter.itemIdsInFilter.state = { itemIds: [1], brushing: false };
    assert.equal(redraw.mock.callCount(), 1, type);
    await plot.update();
    assert.equal(draw.mock.callCount(), 2, type);
    plot.remove();
  }
});

test("only a changed input filter replaces a manual selection during an update", async (t) => {
  const filters = ["first", "manual", "next"].map(makeFilter);
  const [first, manual, next] = filters;
  const plot = makePlot("MetaDataHistogram", filters, {
    data: { filterId: first.id },
    fetchData: { url: "/metadata.json" },
  });
  const redraw = t.mock.method(plot, "requestUpdate", () => {});
  const listeners = (filter) => [
    filter.itemIdsInFilter.observers.length,
    filter.highlightItemIds.observers.length,
  ];

  // A response can supply just the property and keep the inline filter.
  let input = { property: "x" };
  t.mock.method(globalThis, "fetch", async () => Response.json(input));
  await plot.make();
  assert.equal(plot.filter, first);
  assert.equal(redraw.mock.callCount(), 0);

  plot.bindFilter({ filterId: manual.id });
  assert.equal(redraw.mock.callCount(), 1);
  input = { property: "y", filterId: first.id };
  plot.fetchDataNow = true;
  await plot.update();
  await plot.update();
  assert.equal(plot.filter, manual);
  assert.deepEqual(listeners(first), [0, 0]);
  assert.deepEqual(listeners(manual), [1, 1]);

  input.filterId = next.id;
  plot.fetchDataNow = true;
  await plot.update();
  assert.equal(plot.filter, next);
  assert.deepEqual(listeners(manual), [0, 0]);
  assert.deepEqual(listeners(next), [1, 1]);

  input.filterId = null;
  plot.fetchDataNow = true;
  await plot.update();
  assert.equal(plot.filter, null);
  assert.deepEqual(listeners(next), [0, 0]);
  assert.equal(redraw.mock.callCount(), 1);
  plot.remove();
});

test("inline profiles can change membership without changing their highlight source", async () => {
  const [cases, hover] = ["cases", "hover"].map(makeFilter);
  const plot = makePlot("LineSeries", [cases, hover], {
    data: { series: [] }, layout: { filterId: hover.id },
  });
  await plot.make();
  assert.equal(plot.filter, null);
  assert.equal(plot.highlightFilter, hover);
  plot.data.filterId = cases.id;
  await plot.update();
  assert.equal(plot.filter, cases);
  assert.equal(plot.highlightFilter, hover);
  assert.equal(hover.itemIdsInFilter.observers.length, 0);
  assert.equal(cases.highlightItemIds.observers.length, 0);
  delete plot.data.filterId;
  await plot.update();
  assert.equal(plot.filter, null);
  assert.equal(plot.highlightFilter, hover);
  assert.equal(cases.itemIdsInFilter.observers.length, 0);
  plot.remove();
  assert.equal(hover.highlightItemIds.observers.length, 0);
});
