// Exercise plot resizing, control replacement and teardown on the mixed board.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, waitForModels } from "./fixtures.mjs";

test("a histogram binds its first fetched filter and resizes without fetching again", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  let requests = 0;
  await page.route("**/histogram-input.json", (route) => {
    requests++;
    return route.fulfill({ json: { filterId: "filter-0", property: "Average f" } });
  });

  const histogram = await page.evaluateHandle(() => {
    const host = document.createElement("div");
    host.id = "fetched-board";
    document.body.append(host);
    const board = window.testContext.addBoardFromJson({
      position: { targetId: host.id, width: 450, height: 300 },
      boxes: [{
        position: { x: 0, y: 0, width: 300, height: 220 },
        component: {
          type: "MetaDataHistogram",
          fetchData: { url: "/histogram-input.json" },
          layout: { margin: { top: 5, right: 20, bottom: 30, left: 53 } },
        },
      }],
    });
    board.make();
    return board.boxes[0];
  });
  const areaId = await histogram.evaluate((box) => box.component.plotAreaId);
  const brush = page.locator(`#${areaId} .gbrush`);
  await brush.waitFor({ state: "attached" });
  const margin = await histogram.evaluate(({ component }) => component.layout.margin);
  assert.deepEqual(margin, { top: 24, right: 20, bottom: 36, left: 53 });
  const bins = await histogram.evaluate(({ component }) => {
    const inline = window.testBoard.boxes.find((box) => {
      return box.component.componentType === "MetaDataHistogram";
    });
    const counts = (plot) => plot.plotAreaSel.selectAll(".bar").data().map((bin) => bin.length);
    return { fetched: counts(component), inline: counts(inline.component) };
  });
  assert.ok(bins.inline.length > 0);
  assert.deepEqual(bins.fetched, bins.inline);

  const result = await histogram.evaluate(async (box) => {
    const plot = box.component;
    const { itemIdsInFilter, highlightItemIds } = plot.filter;
    const counts = () => [itemIdsInFilter.observers.length, highlightItemIds.observers.length];
    const axes = () => {
      const svg = document.getElementById(plot.plotAreaId);
      return [
        svg.querySelector(".x-axis .domain").getBBox().width,
        svg.querySelector(".y-axis .domain").getBBox().height,
      ];
    };

    const before = counts();
    const [width, height] = axes();
    box.width += 60;
    box.height += 40;
    box.update();
    await plot.update();
    const [newWidth, newHeight] = axes();
    const resized = counts();
    plot.removePlot();
    return { before, resized, after: counts(), growth: [newWidth - width, newHeight - height] };
  });

  assert.equal(requests, 1);
  assert.deepEqual(result.growth, [60, 40]);
  assert.deepEqual(result.resized, result.before);
  assert.deepEqual(result.after, result.before.map((count) => count - 1));
  assert.equal(await brush.count(), 0);
});

test("slider replacement preserves live values and releases obsolete bindings", async (t) => {
  const page = await openBoard(t);
  const plot = await page.evaluateHandle(() => {
    return window.testBoard.boxes.find((b) => b.component.componentType === "DimensionSliders").component;
  });
  const cut = "Cut position";
  const time = "Time step";
  await page.getByRole("slider", { name: cut }).press("ArrowRight");

  async function replace(names, expectedValues, expectedObservers) {
    const observers = await plot.evaluate(async (sliders, names) => {
      sliders.data = { sliders: names.map((dimensionName) => ({ dimensionName, value: 0.2 })) };
      await sliders.update();
      await sliders.update();
      return sliders.contextState.dimensions.map((dim) => dim.observers.length);
    }, names);
    assert.deepEqual(observers, expectedObservers);
    assert.deepEqual(await page.locator(".dim-slider-title").allTextContents(), names);
    assert.deepEqual(await page.locator(".dim-slider-value").allTextContents(), expectedValues);
  }

  await replace([cut, time], ["0.6", "0.2"], [1, 1]);
  await replace([time, cut], ["0.2", "0.6"], [1, 1]);
  await replace([time], ["0.2"], [0, 1]);
  await replace([], [], [0, 0]);
  await replace([cut], ["0.6"], [1, 0]);
  const remaining = await plot.evaluate((sliders) => {
    sliders.removePlot();
    return sliders.contextState.dimensions.map((dim) => dim.observers.length);
  });
  assert.deepEqual(remaining, [0, 0]);
  assert.equal(await page.getByRole("slider").count(), 0);
});

test("changing metadata properties replaces the active dimension and its group", async (t) => {
  const page = await openBoard(t);
  const result = await page.evaluate(async () => {
    const [histogram, bars] = window.testBoard.boxes.map((box) => box.component);
    const firstGroup = bars.group;
    await bars.update();
    const retained = bars.group === firstGroup;
    histogram.data = { filterId: "filter-0", property: "Peak f" };
    bars.data = { filterId: "filter-0", property: "Simulation type" };
    await histogram.update();
    await bars.update();
    const label = histogram.plotAreaSel.select(".x-axis-label").text();
    const categories = bars.group.all().map((entry) => entry.key);
    const index = histogram.dimId;
    bars.data = {};
    await bars.update();
    const empty = !bars.group && bars.plotAreaSel.selectAll("rect").empty();
    return { retained, label, categories, index, empty };
  });
  assert.deepEqual(result, {
    retained: true,
    label: "Peak f →",
    categories: ["Laminar", "Turbulent"],
    index: 2,
    empty: true,
  });
});

test("switching filters replaces bar counts, highlights and both listeners", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const result = await page.evaluate(async () => {
    const bars = window.testBoard.boxes[1].component;
    const context = window.testContext;
    const { datasets, filters } = context.sharedState.state;
    context.addFilter(datasets[0].createFilter());
    const [first, second] = filters;
    const listeners = (filter) => [
      filter.itemIdsInFilter.observers.length,
      filter.highlightItemIds.observers.length,
    ];
    const counts = () => bars.group.all().map((item) => item.value);
    const highlighted = () => bars.plotAreaSel.selectAll("rect")
      .filter(function () { return this.style.strokeWidth === "4px"; })
      .data().map((item) => item.key);

    const before = listeners(first);
    const initial = counts();
    second.requestSetContinuousFilterRange.state = { dimId: 0, range: [0.7, 0.84], brushing: false };
    second.highlightItemIds.state = { itemIds: ["item_01"] };
    bars.boxEvents.data.fetchByFilter.state = { filterId: second.id };
    bars.boxEvents.data.fetchByFilter.state = { filterId: second.id };
    await new Promise(requestAnimationFrame);
    const switched = counts();
    const current = listeners(second);
    const released = listeners(first).map((count, i) => before[i] - count);
    first.highlightItemIds.state = { itemIds: ["item_00"] };
    const active = highlighted();
    second.highlightItemIds.state = { itemIds: [] };
    const cleared = highlighted();
    second.requestSetContinuousFilterRange.state = { dimId: 0, range: [0.7, 0.8], brushing: false };
    await new Promise(requestAnimationFrame);
    const filtered = counts();
    bars.removePlot();
    return { initial, switched, released, current, active, cleared, filtered, after: listeners(second) };
  });
  assert.deepEqual(result, {
    initial: [2, 2],
    switched: [1, 1],
    released: [1, 1],
    current: [1, 1],
    active: ["Improved"],
    cleared: [],
    filtered: [1, 0],
    after: [0, 0],
  });
});

test("a line cut keeps its dimension through empty data and releases it on removal", async (t) => {
  const page = await openBoard(t);
  await page.locator(".plot-series").nth(3).waitFor();
  const lifecycle = await page.evaluate(async () => {
    const box = window.testBoard.boxes.find((entry) => entry.component.componentType === "LineSeries");
    const lines = box.component;
    const data = lines.data;
    const dimensionName = "Line cut";
    lines.layout.cuts = [{ type: "x", dimensionName, value: 0 }];
    await lines.update();
    const dimension = lines.contextState.dimensions.find((entry) => entry.name === dimensionName);
    const state = () => ({
      value: dimension.state.value,
      observers: dimension.observers.length,
      paths: document.querySelectorAll(".cut-line").length,
    });

    const initial = state();
    lines.data = { series: [] };
    await lines.update();
    const empty = state();
    dimension.state = { value: 0.3, brushing: false };
    lines.data = data;
    await lines.update();
    await lines.update();
    const restored = state();
    lines.removePlot();
    return [initial, empty, restored, state()];
  });
  assert.deepEqual(lifecycle, [
    { value: 0, observers: 1, paths: 1 },
    { value: 0, observers: 1, paths: 0 },
    { value: 0.3, observers: 1, paths: 1 },
    { value: 0.3, observers: 0, paths: 0 },
  ]);
});
