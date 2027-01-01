// Reopen exported boards against the same dataset and filter definitions.
//
// Exercise the actual toolbar download as well as a nested static group.

import assert from "node:assert/strict";
import { json } from "node:stream/consumers";
import { test } from "node:test";
import { openBoard, waitForModels } from "./fixtures.mjs";

const downloadButton = page => page.getByRole("button", { name: "Download board JSON" });

async function downloadBoard(page) {
  const pending = page.waitForEvent("download");
  await downloadButton(page).click();
  const download = await pending;
  assert.equal(download.suggestedFilename(), "board.json");
  return json(await download.createReadStream());
}

async function reopen(page, description) {
  await page.evaluate(() => window.testBoard.remove());
  assert.equal(await page.locator("#board-root").count(), 1);
  assert.equal(await page.locator("#board-root > *").count(), 0);
  await page.evaluate((saved) => {
    window.testBoard = window.testContext.addBoardFromJson(saved);
    window.testBoard.make();
  }, description);
}

async function checkItems(page, ids) {
  await waitForModels(page, ids.length);
  await page.waitForFunction((n) => document.querySelectorAll(".plot-series").length === n, ids.length);
  const result = await page.evaluate(() => {
    const plots = window.testBoard.boxes.map((box) => box.component);
    const lines = plots.find((plot) => plot.componentType === "LineSeries");
    const group = plots.find((plot) => plot.ctrl);
    const children = document.getElementById(group.plotAreaId).querySelectorAll(".board-box");
    return {
      series: lines.data.series.map((line) => line.itemId).sort(),
      models: group.boxState.boxes.map((box) => box.itemId).sort(),
      elements: children.length,
    };
  });
  assert.deepEqual(result, { series: ids, models: ids, elements: ids.length });
}

test("the dashboard reopens a selection and loads only its profiles and models", async (t) => {
  const page = await openBoard(t, "/test/index.html");

  const all = ["item_00", "item_01", "item_02", "item_03"];
  const baseline = ["item_00", "item_02"];
  const bar = page.locator(".bar-row", { hasText: "Baseline" }).locator("rect");
  await checkItems(page, all);
  await bar.click();
  await checkItems(page, baseline);

  // Start a fresh Context with the saved JSON and the page's usual asset reader.
  const saved = await page.evaluate(() => window.testContext.toSpec());
  assert.deepEqual(await downloadBoard(page), saved.boards[0]);
  await page.route("**/test/session.json", route => route.fulfill({ json: saved }));
  const reads = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/test/items/")) {
      reads.push(path);
    }
  });
  await page.reload();
  await page.waitForFunction(() => window.testBoard);
  await checkItems(page, baseline);
  assert.deepEqual(reads.sort(), [
    "/test/items/item_00/line.json",
    "/test/items/item_00/model.glb",
    "/test/items/item_02/line.json",
    "/test/items/item_02/model.glb",
  ]);
  assert.deepEqual(await page.evaluate(() => window.testContext.toSpec()), saved);

  await bar.click();
  await checkItems(page, all);
});

test("a toolbar download reopens with live filters and regenerates each viewer once", async (t) => {
  const page = await openBoard(t);
  const all = ["item_00", "item_01", "item_02", "item_03"];
  await checkItems(page, all);
  const saved = await downloadBoard(page);
  assert.equal(saved.position.targetId, "board-root");
  assert.equal(saved.position.downloadIcon, true);
  assert.equal(saved.boxes.length, 6);
  const [histogram, , , lines, group] = saved.boxes;
  assert.deepEqual(histogram.component.data, { filterId: "filter-0", property: "Average f" });
  assert.deepEqual(lines.component.data, {});
  assert.deepEqual(lines.component.fetchData.dataFilterConfig, { cProperty: "Simulation type" });
  assert.equal(lines.component.fetchData.itemIds, undefined);
  assert.equal(group.options.autoLayout, true);
  assert.deepEqual(group.boxes, []);
  const controller = group.component.ctrl;
  assert.equal(controller.type, "GLTFViewer");
  assert.equal(controller.fetchData.urlTemplate, "/test/data/smoke/${itemId}/model.gltf");
  assert.equal(controller.fetchData.itemIds, undefined);

  await reopen(page, saved);
  await checkItems(page, all);
  assert.deepEqual(await downloadBoard(page), saved);

  const bar = page.locator("svg.plot-area").filter({ hasText: "Baseline" }).locator("rect").first();
  await bar.click();
  await checkItems(page, ["item_00", "item_02"]);
  const filtered = (await downloadBoard(page)).boxes.find((box) => box.component.ctrl);
  assert.deepEqual(filtered.boxes, []);
  assert.equal(filtered.component.ctrl.fetchData.itemIds, undefined);
  await bar.click();
  await checkItems(page, all);

  // A second page supplies independent dataset and filter objects with the same IDs.
  const fresh = await openBoard(t);
  await waitForModels(fresh, all.length);
  await reopen(fresh, saved);
  await checkItems(fresh, all);
  assert.deepEqual(await downloadBoard(fresh), saved);
});

test("static children keep their data and layout beside a nested controller", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const points = [{ x: 0, y: 1 }, { x: 1, y: 2 }];
  const data = { series: [{ itemId: 0, label: "Reference", data: points }] };
  const line = {
    position: { x: 11, y: 14, width: 330, height: 230, margin: 3 },
    options: { fixed: true, componentMargin: { top: 4, left: 8, right: 6, bottom: 2 } },
    component: { type: "LineSeries", itemId: 0, data, layout: { lineWidth: 4, panZoom: false } },
    boxes: [],
  };
  const ctrl = {
    type: "GLTFViewer",
    layout: { width: 180, height: 180 },
    fetchData: {
      urlTemplate: "/test/data/smoke/${itemId}/model.gltf",
      dataMode: "url",
      itemIds: ["item_01"],
    },
  };
  const viewers = {
    position: { x: 360, y: 14, width: 240, height: 230 },
    component: { type: "PlotGroup", ctrl },
    boxes: [],
  };
  await reopen(page, {
    position: { targetId: "board-root", width: 700, height: 350, downloadIcon: false },
    boxes: [{
      position: { x: 10, y: 15, width: 650, height: 300 },
      component: { type: "PlotGroup" },
      boxes: [line, viewers],
    }],
  });
  await waitForModels(page, 1);
  const snapshot = () => page.evaluate(() => JSON.parse(JSON.stringify(window.testBoard.toJson())));
  const saved = await snapshot();
  assert.equal(saved.position.downloadIcon, false);
  const [reference, group] = saved.boxes[0].boxes;
  assert.deepEqual(reference.position, line.position);
  assert.equal(reference.options.fixed, true);
  assert.deepEqual(reference.options.componentMargin, line.options.componentMargin);
  assert.equal(reference.component.itemId, 0);
  assert.deepEqual(reference.component.data, data);
  assert.deepEqual(group.boxes, []);

  await reopen(page, saved);
  await waitForModels(page, 1);
  assert.equal(await downloadButton(page).count(), 0);
  const path = page.locator('[series-name="Reference"] path.line');
  assert.equal(await path.evaluate((node) => getComputedStyle(node).strokeWidth), "4px");
  assert.deepEqual(await snapshot(), saved);
});

test("choosing another filter or an explicit list survives reopening during a fetch", async (t) => {
  const page = await openBoard(t);
  await checkItems(page, ["item_00", "item_01", "item_02", "item_03"]);
  const filtered = await page.evaluate(() => {
    const context = window.testContext;
    const { datasets, filters } = context.sharedState.state;
    context.addFilter(datasets[0].createFilter());
    const second = filters[1];
    second.itemIdsInFilter.state = { itemIds: ["item_02", "item_03"], brushing: false };
    const [histogram, , , lines, group] = window.testBoard.boxes;
    for (const box of [histogram, lines, group]) {
      box.component.boxEvents.data.fetchByFilter.state = { filterId: second.id };
    }
    return window.testBoard.toJson();
  });
  const [histogram, , , lines, group] = filtered.boxes;
  assert.equal(histogram.component.data.filterId, "filter-1");
  for (const source of [lines.component.fetchData, group.component.ctrl.fetchData]) {
    assert.equal(source.filterId, "filter-1");
    assert.equal(source.autoFetchOnFilterChange, true);
    assert.equal(source.itemIds, undefined);
  }
  await reopen(page, filtered);
  await checkItems(page, ["item_02", "item_03"]);

  await page.evaluate(() => {
    const fetch = window.fetch;
    window.fetch = async (url, options) => {
      if (typeof url === "string" && url.endsWith("/item_01/line.json")) {
        window.fetch = fetch;
        await new Promise((resolve) => { window.resumeFetch = resolve; });
      }
      return fetch(url, options);
    };
    const [, , , lines, viewers] = window.testBoard.boxes;
    for (const box of [lines, viewers]) {
      box.component.boxEvents.data.fetchByItemIds.state = { itemIds: ["item_01"] };
    }
  });
  await page.waitForFunction(() => Boolean(window.resumeFetch));
  const selected = await page.evaluate(() => {
    const saved = window.testBoard.toJson();
    window.resumeFetch();
    return saved;
  });
  const [, , , lineBox, viewerBox] = selected.boxes;
  assert.deepEqual(lineBox.component.data, {});
  for (const owner of [lineBox.component, viewerBox.component.ctrl]) {
    assert.deepEqual(owner.fetchData.itemIds, ["item_01"]);
    assert.equal(owner.fetchData.getItemIdsFromFilter, false);
    assert.equal(owner.layout.filterId, "filter-1");
  }
  await reopen(page, selected);
  await checkItems(page, ["item_01"]);
  const bindings = await page.evaluate(() => {
    const [, , , lines, viewers] = window.testBoard.boxes;
    return [lines.component, viewers.boxes[0].component].map((plot) => ({
      filter: plot.filter?.id ?? null, highlight: plot.highlightFilter.id,
    }));
  });
  assert.deepEqual(bindings, [
    { filter: null, highlight: "filter-1" },
    { filter: null, highlight: "filter-1" },
  ]);
});

test("a plain box can contain a controller and its hand-placed child", async (t) => {
  const page = await openBoard(t);
  const ctrl = {
    type: "GLTFViewer",
    layout: { width: 180, height: 180 },
    fetchData: {
      itemIds: ["item_00"],
      urlTemplate: "/test/data/smoke/${itemId}/model.gltf",
      dataMode: "url",
    },
  };
  const slider = {
    type: "DimensionSliders",
    data: { sliders: [{ dimensionName: "Static", value: 0 }] },
  };
  await reopen(page, {
    position: { targetId: "board-root", width: 700, height: 400 },
    boxes: [{
      position: { width: 650, height: 350 },
      boxes: [{
        position: { width: 600, height: 300 },
        component: { type: "PlotGroup", ctrl },
        boxes: [{ position: { x: 230, width: 260, height: 100 }, component: slider }],
      }],
    }],
  });
  await waitForModels(page, 1);
  const saved = await page.evaluate(() => window.testBoard.toJson());
  assert.equal(saved.boxes[0].component, null);
  const group = saved.boxes[0].boxes[0];
  assert.equal(group.boxes.length, 1);
  assert.deepEqual(group.boxes[0].component.data, slider.data);
  await reopen(page, saved);
  await waitForModels(page, 1);
  await page.evaluate(() => {
    const group = window.testBoard.boxes[0].boxes[0];
    group.component.boxEvents.data.fetchByItemIds.state = { itemIds: [] };
  });
  await waitForModels(page, 0);
  assert.equal(await page.getByRole("slider", { name: "Static" }).inputValue(), "0");
  const empty = await page.evaluate(() => window.testBoard.toJson());
  assert.deepEqual(empty.boxes[0].boxes[0].component.ctrl.fetchData.itemIds, []);
  await reopen(page, empty);
  assert.equal(await page.locator(".board-box").count(), 3);
});
