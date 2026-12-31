// Exercise interactions, selection changes and nested box ownership on the reference boards.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, waitForModels } from "./fixtures.mjs";

test("inline plots draw once at mount, including a child added to an automatic layout", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const widths = await page.evaluate(async () => {
    const { Box, LineSeries } = await import("/build/dbslice.js");
    const host = document.createElement("div");
    host.id = "inline-plots";
    document.body.append(host);
    const series = [{ itemId: "a", data: [{ x: 0, y: 1 }, { x: 1, y: 2 }] }];
    const board = window.testContext.addBoardFromJson({
      position: { targetId: host.id, width: 1000, height: 300 },
      boxes: [
        {
          position: { width: 300, height: 230 },
          component: { type: "LineSeries", data: { series } },
        },
        {
          position: { x: 310, width: 300, height: 230 },
          component: { type: "LineSeriesGL", data: { series } },
        },
        {
          position: { x: 620, width: 360, height: 280 },
          options: { autoLayout: true },
          component: { type: "PlotGroup" },
        },
      ],
    });
    const [svg, webgl, group] = board.boxes;
    const child = new Box({
      width: 300,
      height: 230,
      component: new LineSeries.Component({ data: { series } }),
    });
    const plots = [svg, webgl, child];
    const draws = plots.map(({ component }) => {
      const widths = [];
      const draw = component.updateContent.bind(component);
      component.updateContent = () => {
        widths.push(component.width);
        return draw();
      };
      return widths;
    });

    board.make();
    group.updateBoxes({ boxesToAdd: [child] });
    await new Promise(requestAnimationFrame);
    for (const box of plots) {
      box.width += 20;
      box.update();
    }
    await new Promise(requestAnimationFrame);
    window.testContext.removeBoard(board);
    return draws;
  });
  // The box reserves ten pixels on either side of the component.
  assert.deepEqual(widths, [[280, 300], [280, 300], [280, 300]]);
});

test("SVG profiles show one sample deviation either side of each group mean", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const bands = await page.evaluate(async () => {
    const { Box, LineSeries } = await import("/build/dbslice.js");
    const series = [
      { cKey: "A", data: [{ x: 1, y: 2 }, { x: 3, y: 8 }] },
      { cKey: "B", data: [{ x: 1, y: 5 }, { x: 3, y: 9 }] },
      { cKey: "A", data: [{ x: 1, y: 4 }, { x: 3, y: 5 }] },
      { cKey: "A", data: [{ x: 1, y: 6 }, { x: 3, y: 2 }] },
    ];
    const transposed = series.map(({ cKey, data }) => ({
      cKey,
      data: data.map(({ x, y }) => ({ x: y, y: x })),
    }));

    const vertical = new LineSeries.Component({ layout: { yAxisMean: true }, data: { series } });
    const horizontal = new LineSeries.Component({
      layout: { xAxisMean: true },
      data: { series: transposed },
    });
    const boxesToAdd = [vertical, horizontal].map((component) => new Box({ component }));
    window.testBoard.updateBoxes({ boxesToAdd });
    await new Promise(requestAnimationFrame);
    return {
      vertical: vertical.plotAreaSel.selectAll(".area").data(),
      horizontal: horizontal.plotAreaSel.selectAll(".area").data(),
    };
  });

  // A has sample deviations of 2 and 3. B has one profile and zero band width.
  assert.deepEqual(bands.vertical, [
    { c: "A", data: [{ x: 1, y: 4, y0: 2, y1: 6 }, { x: 3, y: 5, y0: 2, y1: 8 }] },
    { c: "B", data: [{ x: 1, y: 5, y0: 5, y1: 5 }, { x: 3, y: 9, y0: 9, y1: 9 }] },
  ]);
  assert.deepEqual(bands.horizontal, [
    { c: "A", data: [{ y: 1, x: 4, x0: 2, x1: 6 }, { y: 3, x: 5, x0: 2, x1: 8 }] },
    { c: "B", data: [{ y: 1, x: 5, x0: 5, x1: 5 }, { y: 3, x: 9, x0: 9, x1: 9 }] },
  ]);
});

test("the reference and metadata pages mount their plots", async (t) => {
  const reference = await openBoard(t, "/test/index.html");
  await waitForModels(reference, 4);
  assert.equal(await reference.locator(".plot-series").count(), 4);

  const metadata = await openBoard(t, "/test/plot-tests/meta-data/index.html");
  assert.ok(await metadata.locator(".point").count() > 0);
  assert.equal(await metadata.locator(".keyLabel").count(), 1);
});

test("mixed board loads four models, points and series with hover and axis zoom", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  await page.locator(".plot-series").nth(3).waitFor();
  assert.equal(await page.locator(".point").count(), 4);
  assert.equal(await page.locator(".plot-series").count(), 4);

  for (const selector of [".point", "path.line"]) {
    const mark = page.locator(selector).first();
    await mark.dispatchEvent("mouseover");
    const tip = page.locator(".board-box-component")
      .filter({ has: mark })
      .locator(".tool-tip");
    assert.equal(await tip.evaluate((node) => node.style.opacity), "1");
    assert.ok(await tip.textContent());
    await mark.dispatchEvent("mouseout");
    assert.equal(await tip.evaluate((node) => node.style.opacity), "0");
  }

  const chart = page.locator("svg.plot-area").filter({ has: page.locator("path.line") });
  const domains = () => chart.evaluate((svg) => {
    const series = window.testBoard.getAllBoxes.find((box) => box.component.plotAreaId === svg.id);
    const { xScale, yScale } = series.component.lineRenderer;
    return { x: xScale.domain(), y: yScale.domain() };
  });
  for (const [axis, other] of [["x", "y"], ["y", "x"]]) {
    const initial = await domains();
    await chart.locator(".axis-" + axis).dispatchEvent("wheel", { deltaY: -100 });
    const changed = await domains();
    assert.notDeepEqual(changed[axis], initial[axis]);
    assert.deepEqual(changed[other], initial[other]);
  }
});

test("a dimension slider publishes its value and a filter plot accepts spaces in names", async (t) => {
  const page = await openBoard(t);
  const slider = page.locator("input.dim-slider");
  await slider.press("ArrowRight");
  assert.equal(await page.locator(".dim-slider-value").textContent(), "0.6");
  const state = await page.evaluate(() => {
    const { dimensions } = window.testBoard.sharedStateByAncestorId.context.state;
    return dimensions.find((dimension) => dimension.name === "Cut position").state;
  });
  assert.deepEqual(state, { value: 0.6, brushing: false });

  await page.locator(".board").click({ position: { x: 50, y: 805 } });
  await page.getByRole("button", { name: "Filters" }).click();
  await page.locator(".plot-title .plot-icon").click();
  await page.getByRole("button", { name: "Rank correlation" }).click();
  await page.locator(".dropdown-container select").selectOption("Peak f");
  await page.locator('input[value="Average f"]').check();
  await page.getByRole("button", { name: "Make plot" }).click();
  assert.equal(await page.locator(".keyLabel").textContent(), "Average f");
});

test("filtering reuses surviving models and removes their render subscriptions", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const group = await page.evaluateHandle(() => {
    return window.testBoard.boxes.find((box) => box.component.ctrl);
  });

  async function checkChildren(expected) {
    await waitForModels(page, expected.length);
    const state = await group.evaluate((box) => {
      const models = box.boxes.map((child) => [child.component.itemId, child.id]);
      const observers = box.component.boardEvents.webgl.render.observers;
      return {
        models: Object.fromEntries(models),
        ids: box.component.boxState.boxes.map((child) => child.itemId).sort(),
        elements: document.getElementById(box.id).querySelectorAll(".board-box").length,
        renderIds: observers.filter((o) => o.data).map((o) => o.data.boxId).sort()
      };
    });
    assert.deepEqual(state.ids, expected);
    assert.equal(state.elements, expected.length);
    assert.deepEqual(state.renderIds, Object.values(state.models).sort());
    return state.models;
  }

  const all = ["item_00", "item_01", "item_02", "item_03"];
  const original = await checkChildren(all);
  const bar = page.locator("svg.plot-area").filter({ hasText: "Baseline" }).locator("rect").first();
  await bar.click();
  const retained = await checkChildren(["item_00", "item_02"]);
  assert.equal(retained.item_00, original.item_00);
  assert.equal(retained.item_02, original.item_02);

  await bar.click();
  await checkChildren(all);
  await page.evaluate(() => {
    const [filter] = window.testBoard.sharedStateByAncestorId.context.state.filters;
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [10, 11], brushing: false };
  });
  await checkChildren([]);
  await group.evaluate((box) => box.component.removePlot());
  assert.equal(await page.locator(".plot-title", { hasText: "GLTF viewers" }).count(), 0);
});

test("a second board pans nested boxes once and tears down a complete subtree", async (t) => {
  const page = await openBoard(t);
  const result = await page.evaluate(() => {
    const host = document.createElement("div");
    host.id = "other";
    document.body.append(host);
    const board = window.testContext.addBoardFromJson({
      position: { targetId: host.id, width: 400, height: 300 },
      boxes: [{
        position: { x: 10, y: 10, width: 300, height: 250 },
        component: { type: "PlotGroup" },
        boxes: [{
          position: { x: 15, y: 10, width: 200, height: 100 },
          component: {
            type: "DimensionSliders",
            data: { sliders: [{ dimensionName: "Cut position" }] }
          },
          boxes: []
        }]
      }]
    });
    board.make();
    const [root, child] = board.getAllBoxes;
    const [dimension] = window.testContext.sharedState.state.dimensions;
    const before = dimension.observers.length;
    const left = () => document.getElementById(child.id).getBoundingClientRect().left;
    const start = left();
    board.zoomed({ transform: { x: 50, y: 0, k: 1 } });
    const movement = left() - start;
    root.component.removePlot();
    return {
      boardId: child.boardId,
      movement,
      remaining: document.getElementById(board.id).querySelectorAll(".board-box").length,
      released: before - dimension.observers.length
    };
  });
  assert.deepEqual(result, { boardId: "board-1", movement: 50, remaining: 0, released: 1 });
});

test("histogram brushing, empty results and clearing preserve dataset bounds", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const brush = page.locator(".gbrush");
  const bounds = await brush.locator(".overlay").boundingBox();
  const x = (fraction) => bounds.x + bounds.width * fraction;
  const y = bounds.y + bounds.height / 2;

  async function drag(from, to) {
    await page.mouse.move(x(from), y);
    await page.mouse.down();
    await page.mouse.move(x(to), y, { steps: 5 });
    await page.mouse.up();
  }

  async function checkSelection(expectedIds) {
    await waitForModels(page, expectedIds.length);
    await page.waitForFunction((count) => {
      return document.querySelectorAll(".point").length === count &&
        document.querySelectorAll(".plot-series").length === count;
    }, expectedIds.length);
    const state = await page.evaluate(() => {
      const { datasets, filters } = window.testContext.sharedState.state;
      const filter = filters[0];
      const { itemIds, brushing } = filter.itemIdsInFilter.state;
      return {
        itemIds: [...itemIds].sort(),
        brushing,
        bounds: datasets[0].continuousExtents["Average f"],
        filterBounds: filter.continuousExtents["Average f"],
      };
    });
    assert.deepEqual(state, {
      itemIds: expectedIds,
      brushing: false,
      bounds: [0.71, 1.07],
      filterBounds: [0.71, 1.07],
    });
  }

  const all = ["item_00", "item_01", "item_02", "item_03"];
  await drag(0.02, 0.5);
  await checkSelection(["item_00", "item_01"]);
  await page.mouse.click(x(0.85), y);
  await checkSelection(all);
  await brush.locator(".selection").waitFor({ state: "hidden" });

  // The middle fifth of the axis falls between the observations at 0.83 and 0.95.
  await drag(0.4, 0.6);
  await checkSelection([]);
  const bars = page.locator(".gbars .bar");
  assert.ok(await bars.count() > 0);
  assert.ok(await bars.evaluateAll((nodes) => nodes.every((node) => node.height.baseVal.value === 0)));
  await page.mouse.click(x(0.85), y);
  await checkSelection(all);
});

test("lines and viewers follow the selected IDs when a filter changes mid-request", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  await page.locator(".plot-series").nth(3).waitFor();
  const plots = await page.evaluateHandle(() => {
    const plots = window.testBoard.boxes.map((box) => box.component);
    const lines = plots.find((plot) => plot.componentType === "LineSeries");
    const viewers = plots.find((plot) => plot.ctrl);
    const context = window.testContext;
    const { filters, datasets } = context.sharedState.state;
    context.addFilter(datasets[0].createFilter());
    const [first, second] = filters;
    Object.freeze(lines.fetchData.dataFilterConfig);
    Object.freeze(lines.fetchData);
    Object.freeze(viewers.ctrl.fetchData);
    return { lines, viewers, first, second };
  });

  const readSeries = () => plots.evaluate(({ lines }) => {
    return lines.data.series.map(({ itemId, label, cKey }) => [itemId, label, cKey]);
  });
  const baseline = ["item_00", "Laminar baseline", "Laminar"];
  const improved = ["item_03", "Turbulent improved", "Turbulent"];
  assert.deepEqual((await readSeries())[0], baseline);

  await plots.evaluate(({ lines }) => {
    // Hold one real response beyond cancellation to exercise the completion guard.
    const fetch = window.fetch;
    window.fetch = async (url, options) => {
      if (url.endsWith("/item_01/line.json")) {
        const response = await fetch(url);
        return new Promise((resolve) => {
          window.releaseLine = () => resolve(response);
        });
      }
      return fetch(url, options);
    };
    lines.boxEvents.data.fetchByItemIds.state = { itemIds: ["item_01"] };
  });
  await page.waitForFunction(() => window.releaseLine !== undefined);
  await plots.evaluate(({ lines, viewers, second }) => {
    second.itemIdsInFilter.state = { itemIds: ["item_03", "item_00"], brushing: false };
    for (const plot of [lines, viewers]) {
      plot.boxEvents.data.fetchByFilter.state = { filterId: second.id };
    }
  });
  await page.waitForFunction(() => document.querySelectorAll(".plot-series").length === 2);
  await waitForModels(page, 2);
  await plots.evaluate(({ first }) => {
    window.releaseLine();
    first.itemIdsInFilter.state = { itemIds: [], brushing: false };
  });
  await page.waitForFunction(() => window.testBoard.fetchCount === 0);
  assert.deepEqual(await readSeries(), [improved, baseline]);
  assert.deepEqual(await page.locator(".plot-series").evaluateAll((marks) => {
    return marks.map((mark) => mark.getAttribute("series-name"));
  }), [improved[1], baseline[1]]);
  const ids = await plots.evaluate(({ viewers }) => viewers.boxState.boxes.map((box) => box.itemId));
  assert.deepEqual(ids.sort(), ["item_00", "item_03"]);

  await plots.evaluate(({ second }) => {
    second.itemIdsInFilter.state = { itemIds: ["item_00"], brushing: false };
  });
  await page.waitForFunction(() => document.querySelectorAll(".plot-series").length === 1);
  await waitForModels(page, 1);
  assert.deepEqual(await readSeries(), [baseline]);
  await page.locator("path.line").dispatchEvent("mouseover");
  const highlight = await plots.evaluate(({ second }) => second.highlightItemIds.state.itemIds);
  assert.deepEqual(highlight, ["item_00"]);

  const remaining = await plots.evaluate(({ lines, viewers, second }) => {
    for (const plot of [lines, viewers]) {
      plot.boxEvents.data.fetchByItemIds.state = { itemIds: [] };
    }
    const membership = second.itemIdsInFilter.observers.length;
    second.itemIdsInFilter.state = { itemIds: ["item_02"], brushing: false };
    return membership;
  });
  assert.equal(remaining, 0);
  await waitForModels(page, 0);
  await page.locator(".plot-series").waitFor({ state: "detached" });
  assert.deepEqual(await readSeries(), []);
});

test("retained and new viewers both highlight from the selected filter", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const fixture = await page.evaluateHandle(() => {
    const group = window.testBoard.boxes.find((box) => box.component.ctrl);
    const context = window.testContext;
    const { filters, datasets } = context.sharedState.state;
    context.addFilter(datasets[0].createFilter());
    const [first, second] = filters;
    const selection = group.component.boxEvents.data;
    group.component.ctrl.layout.highlightItems = true;
    selection.fetchByItemIds.state = { itemIds: [] };
    return { group, selection, first, second };
  });
  await waitForModels(page, 0);
  await fixture.evaluate(({ selection }) => {
    selection.fetchByItemIds.state = { itemIds: ["item_00"] };
  });
  await waitForModels(page, 1);
  const retainedId = await fixture.evaluate(({ group, selection, first, second }) => {
    const retained = group.boxes[0].id;
    first.highlightItemIds.state = { itemIds: ["item_00"] };
    second.itemIdsInFilter.state = { itemIds: ["item_00", "item_02"], brushing: false };
    second.highlightItemIds.state = { itemIds: ["item_02"] };
    selection.fetchByFilter.state = { filterId: second.id };
    return retained;
  });
  await waitForModels(page, 2);
  const result = await fixture.evaluate(({ group, first, second }) => {
    const highlighted = () => group.boxes
      .filter((box) => document.getElementById(box.component.id).style.outlineWidth === "4px")
      .map((box) => box.component.itemId);
    first.highlightItemIds.state = { itemIds: ["item_00"] };
    const initial = highlighted();
    second.highlightItemIds.state = { itemIds: ["item_00"] };
    const updated = highlighted();
    const retained = group.boxes.find((box) => box.component.itemId === "item_00").id;
    group.component.removePlot();
    return { retained, initial, updated, remaining: second.highlightItemIds.observers.length };
  });
  assert.deepEqual(result, {
    retained: retainedId, initial: ["item_02"], updated: ["item_00"], remaining: 0,
  });
});

test("the item selector keeps numeric IDs and labels from the chosen dataset", async (t) => {
  const page = await openBoard(t);
  await page.locator(".plot-series").nth(3).waitFor();
  await page.route("**/smoke/1/line.json", (route) => {
    return route.fulfill({ path: "test/data/smoke/item_00/line.json" });
  });
  const plot = await page.evaluateHandle(async () => {
    const { Dataset } = await import("/build/dbslice.js");
    const dataset = new Dataset({
      data: [{ itemId: 1, label: "Numeric ID", "Simulation type": "Laminar" }],
      categoricalProperties: ["Simulation type"],
    });
    dataset.applyOptions();
    window.testContext.addDataset(dataset);
    const filter = dataset.createFilter();
    window.testContext.addFilter(filter);
    const lines = window.testBoard.boxes.find((box) => box.component.componentType === "LineSeries");
    lines.component.boxEvents.data.fetchByFilter.state = { filterId: filter.id };
    lines.component.selectItemIds();
    return lines.component;
  });
  const checkbox = page.getByRole("checkbox", { name: "1" });
  assert.equal(await checkbox.isChecked(), true);
  await page.getByRole("button", { name: "Apply" }).click();
  await page.locator('.plot-series[series-name="Numeric ID"]').waitFor();
  const ids = await plot.evaluate((lines) => [lines.itemSelection.itemIds[0], lines.data.series[0].itemId]);
  assert.deepEqual(ids, [1, 1]);
});
