// Exercise the histogram through board filter commands and real pointer gestures.
//
// The bin edges and counts below were measured on the original dbslice 3.1.0 board.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard } from "./fixtures.mjs";

const example = "/test/plot-tests/standalone/board.html";
const edges = [
  0.019607084, 0.020, 0.022, 0.024, 0.026, 0.028, 0.030, 0.032, 0.034, 0.036,
  0.038, 0.040, 0.042, 0.044, 0.046, 0.048, 0.050, 0.052, 0.054, 0.056, 0.056331376,
];
const all = [0, 1, 0, 0, 1, 5, 2, 3, 2, 1, 1, 0, 0, 0, 0, 2, 4, 4, 3, 0];
const lower = [0, 1, 0, 0, 1, 5, 2, 3, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0];

test("histogram keeps the original board's edges and counts through the five selections", async (t) => {
  const page = await openBoard(t, example);
  for (const [range, counts] of [
    [null, all],
    [[0.020, 0.040], lower],
    [[0.020, 0.055], all],
    [[0.041, 0.047], all.map(() => 0)],
    [[], all],
  ]) {
    const state = await page.evaluate(async (range) => {
      const plot = window.testBoard.boxes[0].component;
      if (range) {
        plot.filter.requestSetContinuousFilterRange.state = {
          dimId: plot.dimId,
          range,
          brushing: false,
        };
        await new Promise(requestAnimationFrame);
      }
      const bins = plot.plotAreaSel.selectAll(".bar").data();
      return {
        edges: [...bins.map((bin) => bin.x0), bins.at(-1).x1],
        counts: bins.map((bin) => bin.length),
      };
    }, range);
    assert.deepEqual(state, { edges, counts });
  }
});

test("dragging inside the brush moves both ends together while handles resize it", async (t) => {
  const page = await openBoard(t, example);
  const area = await page.locator(".gbrush .overlay").boundingBox();
  const selection = page.locator(".gbrush .selection");
  const y = area.y + area.height / 2;

  async function drag(x, distance) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + distance, y, { steps: 4 });
    await page.mouse.up();
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }

  // Select the higher-loss group, slide to the left and return to the same cases.
  await drag(area.x + area.width * 0.77, area.width * 0.20);
  const first = await selection.boundingBox();
  const centre = first.x + first.width / 2;
  const shift = Math.round(area.width / 2);
  const profiles = page.locator(".plot-series");
  assert.equal(await profiles.count(), 13);

  await drag(centre, -shift);
  const left = await selection.boundingBox();
  assert.ok(Math.abs(left.x - (first.x - shift)) < 1);
  assert.ok(Math.abs(left.width - first.width) < 1);
  assert.equal(await profiles.count(), 9);

  await drag(centre - shift, shift);
  const back = await selection.boundingBox();
  assert.ok(Math.abs(back.x - first.x) < 1);
  assert.ok(Math.abs(back.width - first.width) < 1);
  assert.equal(await profiles.count(), 13);

  await drag(back.x, 12);
  const narrower = await selection.boundingBox();
  assert.ok(Math.abs(narrower.x - back.x - 12) < 1);
  assert.ok(Math.abs(narrower.width - back.width + 12) < 1);
});

test("reBin and resize preserve the original range, linked highlight and other constraints", async (t) => {
  const page = await openBoard(t, example);
  const result = await page.evaluate(async () => {
    const box = window.testBoard.boxes[0];
    const plot = box.component;
    const filter = plot.filter;
    const range = [0.020, 0.040];
    const select = filter.requestSetContinuousFilterRange;
    const lean = filter.continuousProperties.indexOf("compound_lean");
    select.state = { dimId: lean, range: [16, 17], brushing: false };
    select.state = { dimId: plot.dimId, range, brushing: false };
    filter.highlightItemIds.state = { itemIds: ["run_194"] };
    plot.layout.reBin = true;
    await new Promise(requestAnimationFrame);
    const changes = [];
    filter.itemIdsInFilter.subscribe((state) => changes.push(state));
    box.width -= 50;
    box.update();
    await plot.update();
    const bars = plot.plotAreaSel.selectAll(".bar");
    const marked = bars.filter(function () { return this.style.strokeWidth === "4px"; });
    const resized = {
      range: filter.continuousFilterSelectedRanges[plot.dimId],
      bounds: [bars.data()[0].x0, bars.data().at(-1).x1],
      left: plot.plotAreaSel.selectAll(".gbrush .selection").node().x.baseVal.value,
      marked: marked.data().flat().map((item) => item.itemId),
      changes: changes.length,
    };
    select.state = { dimId: plot.dimId, range: [], brushing: false };
    return { resized, ids: filter.itemIdsInFilter.state.itemIds.slice().sort() };
  });
  const { resized } = result;
  assert.deepEqual(resized.range, [0.020, 0.040]);
  assert.ok(resized.marked.includes("run_194"));
  assert.equal(resized.changes, 0);
  // The re-binned domain clips the brush visually, without moving the stored endpoint.
  assert.equal(resized.left, 0);
  assert.ok(Math.abs(resized.bounds[0] - 0.0203631875) < 1e-12);
  assert.ok(Math.abs(resized.bounds[1] - 0.0404532025) < 1e-12);
  assert.deepEqual(result.ids, Array.from({ length: 16 }, (_, i) => `run_${190 + i}`));
});

test("constant values have a usable axis, including zero", async (t) => {
  const page = await openBoard(t, example);
  for (const value of [0, 4, -4]) {
    const result = await page.evaluate(async (value) => {
      const { Dataset } = await import("/build/dbslice.js");
      const dataset = new Dataset({ data: [{ itemId: 1, Yp_hub: value }] });
      dataset.applyOptions();
      const filter = dataset.createFilter();
      window.testContext.addFilter(filter);
      const plot = window.testBoard.boxes[0].component;
      plot.bindFilter({ filterId: filter.id });
      await plot.update();
      const bins = plot.plotAreaSel.selectAll(".bar").data();
      return [bins[0].x0, bins.at(-1).x1, bins.flat().length];
    }, value);
    const padding = (Math.abs(value) || 1) * 0.05;
    assert.deepEqual(result, [value - padding, value + padding, 1]);
  }
});

for (const action of ["remove", "rebind"]) {
  test(`a mid-brush ${action} restores the original dimension and ignores a late mouseup`, async (t) => {
    const page = await openBoard(t, example);
    await page.evaluate(async () => {
      const plot = window.testBoard.boxes[0].component;
      const filter = plot.filter;
      const { datasets } = window.testContext.sharedState.state;
      window.testContext.addFilter(datasets[0].createFilter());
      filter.requestSetContinuousFilterRange.state = {
        dimId: plot.dimId, range: [0.020, 0.040], brushing: false,
      };
      await new Promise(requestAnimationFrame);
    });
    const rect = await page.locator(".gbrush .overlay").boundingBox();
    const y = rect.y + rect.height / 2;
    await page.mouse.move(rect.x + 0.65 * rect.width, y);
    await page.mouse.down();
    await page.mouse.move(rect.x + 0.75 * rect.width, y, { steps: 3 });
    const preview = await page.evaluate((action) => {
      const box = window.testBoard.boxes[0];
      const [first, second] = window.testContext.sharedState.state.filters;
      const { brushing, itemIds } = first.itemIdsInFilter.state;
      if (action === "remove") {
        box.component.removePlot();
      } else {
        box.fetchDataByFilter({ filterId: second.id });
      }
      return { brushing, count: itemIds.length };
    }, action);
    assert.deepEqual(preview, { brushing: true, count: 0 });
    await page.mouse.move(rect.x + 0.98 * rect.width, y);
    await page.mouse.up();
    const result = await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      return window.testContext.sharedState.state.filters.map((filter) => {
        const { brushing, itemIds } = filter.itemIdsInFilter.state;
        return { brushing, count: itemIds.length, range: filter.continuousFilterSelectedRanges[0] ?? [] };
      });
    });
    assert.deepEqual(result, [
      { brushing: false, count: 16, range: [0.020, 0.040] },
      { brushing: false, count: 29, range: [] },
    ]);
    assert.equal(await page.locator(".gbrush").count(), action === "remove" ? 0 : 1);
  });
}
