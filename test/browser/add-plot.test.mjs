// Explore two registered datasets from an empty, editable board.
//
// The stator already holds its profiles. Simulation results must go through
// the host reader only after the user adds a plot.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage, waitForModels } from "./fixtures.mjs";

async function openEditor(t) {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.addStyleTag({ path: "src/style/dbslice.css" });
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const reads = [];
    async function readAsset(url, signal) {
      reads.push(url);
      const response = await fetch("/test/" + url, { signal });
      return url.endsWith(".glb") ? response.arrayBuffer() : response.json();
    }

    const items = [{ itemId: 1, loss: 2, lean: 3 }, { itemId: 2, loss: 4, lean: 5 }];
    const series = items.map(({ itemId, loss }) => ({
      itemId, data: [{ x: 0, y: 0 }, { x: 1, y: loss }],
    }));
    const response = await fetch("/test/session.json");
    const [simulations] = (await response.json()).datasets;
    // A source ID can also be the name of a built-in option.
    simulations.sources.push({
      id: "metadata",
      title: "Transient profiles",
      type: "lineSeries",
      urlTemplate: "./items/${itemId}/${time}.json",
      dimensions: { time: { min: 0, max: 2, step: 1 } },
    });
    const board = await context.addBoardFromSpec({
      id: "explore",
      position: { width: 1000, height: 700 },
      datasets: [{ id: "stator", items, series }, simulations],
      filters: [
        { id: "all", datasetId: "stator" },
        { id: "low", datasetId: "stator", state: [{ property: "loss", range: [0, 3] }] },
      ],
      dimensions: [{ name: "time", value: 1 }],
      plots: [],
    }, { readAsset });
    board.make(document.querySelector("main"));
    window.testBoard = board;
    return { context, reads, readAsset };
  });

  const toolbar = page.locator(".board-top-right-container");
  const open = toolbar.getByRole("button", { name: "Add plot" });
  const dialog = page.getByRole("dialog");
  const field = name => dialog.locator(`select[name="${name}"]`);
  const add = dialog.getByRole("button", { name: "Add plot" });
  return { page, fixture, open, dialog, field, add };
}

test("browsing the catalogue leaves selections, controls and sources untouched", async t => {
  const { page, fixture, open, dialog, field, add } = await openEditor(t);
  const snapshot = () => fixture.evaluate(({ context }) => context.toSpec());
  const before = await snapshot();
  const options = name => field(name).locator("option").evaluateAll(rows => rows.map(o => o.value));
  await open.click();
  assert.deepEqual(await options("filter"), ["all", "low"]);
  assert.equal((await options("plot")).includes("MetaDataBarChart"), false);
  await field("filter").selectOption("low");
  await field("result").selectOption({ label: "Profiles" });
  assert.deepEqual(await options("plot"), ["LineSeries", "LineSeriesGL"]);
  await field("plot").selectOption("LineSeriesGL");
  await field("filter").selectOption("all");
  assert.equal(await field("plot").inputValue(), "LineSeriesGL");
  assert.equal(await dialog.locator(".selection").textContent(), "2 of 2 cases");
  await field("dataset").selectOption("simulations");
  const filters = await options("filter");
  assert.equal(filters.some(id => id === "all" || id === "low"), false);
  await field("plot").selectOption("MetaDataScatter");
  const colours = await options("cProperty");
  assert.ok(["", "Average f", "Model type"].every(value => colours.includes(value)));
  await field("result").selectOption({ label: "models" });
  assert.deepEqual(await options("plot"), ["GLTFViewer"]);
  await field("result").selectOption({ label: "Transient profiles" });
  assert.ok(await add.isDisabled());
  assert.deepEqual((await options("plot")).filter(Boolean), []);
  assert.deepEqual(await snapshot(), before);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await open.click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await fixture.evaluate(({ reads }) => reads), ["./metaData.json"]);
  assert.equal(await page.locator("canvas, .board-box").count(), 0);
});

test("adding a plot creates a missing filter and linked profiles reopen on it", async t => {
  const { page, fixture, open, field, add } = await openEditor(t);
  await open.click();
  await field("dataset").selectOption("simulations");
  await field("plot").selectOption("MetaDataBarChart");
  await field("property").selectOption("Model type");
  await add.click();
  await page.locator(".bar-row rect").first().click();

  await open.click();
  await field("dataset").selectOption("simulations");
  await field("result").selectOption({ label: "profiles" });
  await field("plot").selectOption("LineSeries");
  await add.click();
  const profiles = page.locator(".plot-series");
  await profiles.nth(1).waitFor();
  const ids = () => profiles.evaluateAll(lines => lines.map(line => line.__data__.itemId).sort());
  const selected = await ids();
  assert.equal(selected.length, 2);
  const reads = await fixture.evaluate(({ reads }) => reads.slice(1).sort());
  assert.deepEqual(reads, selected.map(id => `./items/${id}/line.json`));
  const saved = await fixture.evaluate(async ({ context, readAsset }) => {
    const spec = context.toSpec();
    const next = new context.constructor();
    context.dispose();
    const [board] = await next.addSessionFromSpec(spec, { readAsset });
    board.make(document.querySelector("main"));
    return spec;
  });
  const filters = saved.filters.filter(filter => filter.datasetId === "simulations");
  assert.equal(filters.length, 1);
  const plots = saved.boards[0].plots;
  assert.deepEqual(plots.map(plot => plot.data.filterId), [filters[0].id, filters[0].id]);
  assert.equal(plots.find(plot => plot.type === "LineSeries").data.sourceId, "profiles");
  await profiles.nth(1).waitFor();
  assert.deepEqual(await ids(), selected);
});

test("buttons added alongside bars share the same categorical selection", async t => {
  const { page, fixture, open, field, add } = await openEditor(t);
  for (const type of ["MetaDataBarChart", "MetaDataButtons"]) {
    await open.click();
    await field("dataset").selectOption("simulations");
    await field("plot").selectOption(type);
    await field("property").selectOption("Model type");
    await add.click();
  }
  await page.locator(".bar-row rect").first().click();
  const buttons = page.locator(".dbslice-metadata-buttons");
  await buttons.getByRole("button", { name: "Baseline", pressed: true }).click();
  await page.locator('.bar-row[aria-pressed="false"]').filter({ hasText: "Baseline" }).waitFor();
  const plots = await fixture.evaluate(({ context }) => context.toSpec().boards[0].plots);
  assert.deepEqual(plots.map(plot => plot.state.selectedKeys), [[], []]);
});

test("the chosen filter selects resident profiles and scatter colour is optional", async t => {
  const { page, fixture, open, field, add } = await openEditor(t);
  await open.click();
  await field("filter").selectOption("low");
  await field("result").selectOption({ label: "Profiles" });
  await add.click();
  await page.locator(".plot-series").waitFor();
  await open.click();
  await field("filter").selectOption("low");
  await field("plot").selectOption("MetaDataScatter");
  await add.click();
  await page.locator(".point").waitFor();
  const plots = await fixture.evaluate(({ context }) => context.toSpec().boards[0].plots);
  assert.deepEqual(plots[0].data, { filterId: "low" });
  assert.deepEqual(plots[1].data, { filterId: "low", xProperty: "loss", yProperty: "lean" });
  const [first, second] = plots.map(plot => plot.position);
  assert.ok(first.x + first.width <= second.x);
  assert.equal(await page.locator("canvas").count(), 0);
});

test("a model source adds one removable group and saves its template", async t => {
  const { page, fixture, open, field, add } = await openEditor(t);
  await open.click();
  await field("dataset").selectOption("simulations");
  await field("result").selectOption({ label: "models" });
  const preview = JSON.parse(await page.locator("dialog pre").textContent());
  assert.deepEqual(preview.filters, [
    { datasetId: "simulations", id: preview.plots[0].data.filterId },
  ]);
  await add.click();
  await waitForModels(page, 4);
  const spec = await fixture.evaluate(({ context }) => context.toSpec());
  const [group] = spec.boards[0].plots;
  assert.equal(group.type, "PlotGroup");
  assert.equal(group.ctrl.type, "GLTFViewer");
  assert.deepEqual(group.ctrl.data, { sourceId: "models" });
  assert.equal(group.plots, undefined);
  await page.getByRole("button", { name: "Remove plot" }).click();
  assert.equal(await page.locator(".board-box").count(), 0);
});

test("a pinned profile keeps its cases when the filter clears and can follow again", async t => {
  const { page, fixture, open, field, add } = await openEditor(t);
  await open.click();
  await field("filter").selectOption("low");
  await field("result").selectOption("series");
  await field("brushing").selectOption("release");
  await add.click();
  const pin = page.getByRole("button", { name: "Pin cases" });
  await pin.click();
  const saved = await fixture.evaluate(({ context }) => {
    const clearLoss = [{ property: "loss", range: [] }];
    context.getFilter("low").prepareState(clearLoss, { replace: true })();
    return context.toSpec().boards[0].plots[0];
  });
  assert.deepEqual(saved.data, { datasetId: "stator", itemIds: [1] });
  assert.equal(saved.layout.filterId, "low");
  assert.equal(saved.layout.updateDuringBrushing, false);
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  await page.locator(".plot-series").waitFor();
  await pin.click();
  await page.locator(".plot-series").nth(1).waitFor();
  assert.equal(await pin.getAttribute("aria-pressed"), "false");
});

test("cancelling or failing to insert a group leaves its filter and controls unregistered", async t => {
  const { page, fixture, open, field, dialog, add } = await openEditor(t);
  const before = await fixture.evaluate(({ context }) => {
    context.getDataset("simulations").sources.push({
      type: "gltf",
      id: "snapshots",
      urlTemplate: "./items/${itemId}/${time}.glb",
      dimensions: { time: { min: 0, max: 2, step: 1 } },
    });
    window.testBoard.insertPlot = () => {
      throw new Error("Cannot place group");
    };
    return context.toSpec();
  });
  for (const cancel of [true, false]) {
    await open.click();
    await field("dataset").selectOption("simulations");
    await field("result").selectOption("source:snapshots");
    await dialog.getByLabel("time binding").selectOption("new");
    const preview = JSON.parse(await dialog.locator("pre").textContent());
    assert.deepEqual(preview.dimensions, [{ name: "time2", value: 0 }]);
    assert.equal(preview.filters[0].datasetId, "simulations");
    if (cancel) {
      await page.keyboard.press("Escape");
    } else {
      await add.click();
      assert.equal(await dialog.getByRole("alert").textContent(), "Cannot place group");
    }
    assert.deepEqual(await fixture.evaluate(({ context }) => context.toSpec()), before);
    assert.equal(await page.locator(".board-box").count(), 0);
  }
});

test("a failed WebGL mount leaves no new filter or box and the chooser can retry", async t => {
  const { page, fixture, open, field, add, dialog } = await openEditor(t);
  const before = await fixture.evaluate(({ context }) => {
    Object.defineProperty(context.webgl, "renderer", {
      get() {
        throw new Error("WebGL unavailable");
      },
    });
    return context.toSpec();
  });
  await open.click();
  await field("dataset").selectOption("simulations");
  await field("result").selectOption({ label: "profiles" });
  await field("plot").selectOption("LineSeriesGL");
  await add.click();
  assert.equal(await dialog.getByRole("alert").textContent(), "WebGL unavailable");
  assert.deepEqual(await fixture.evaluate(({ context }) => context.toSpec()), before);
  assert.equal(await page.locator(".board-box").count(), 0);
  await field("plot").selectOption("LineSeries");
  await add.click();
  await page.locator(".plot-series").nth(3).waitFor();
});

test("cancelling a single-file read prevents a late addition", async t => {
  const { page, fixture, open, field, add, dialog } = await openEditor(t);
  await fixture.evaluate(async ({ context }) => {
    await context.addSessionFromSpec({
      datasets: [{
        id: "reference",
        items: [{ itemId: 0 }],
        sources: [{ id: "single", type: "gltf", url: "./items/item_00/model.glb" }],
      }],
    });
  });
  let resume;
  const pending = new Promise(resolve => {
    resume = resolve;
  });
  await page.route("**/test/items/item_00/model.glb", async route => {
    await pending;
    await route.fulfill({ path: "test/items/item_00/model.glb" });
  });
  const before = await fixture.evaluate(({ context }) => context.toSpec());
  await open.click();
  await field("dataset").selectOption("reference");
  await field("result").selectOption({ label: "single" });
  assert.equal(await field("filter").isVisible(), false);
  const request = page.waitForRequest("**/model.glb");
  await add.click();
  const file = await request;
  const aborted = page.waitForEvent("requestfailed", { predicate: req => req === file });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await aborted;
  resume();
  assert.deepEqual(await fixture.evaluate(({ context }) => context.toSpec()), before);
  assert.equal(await page.locator(".board-box, canvas").count(), 0);
});
