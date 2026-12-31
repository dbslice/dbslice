// Exercise the public session API through the shipped browser bundle.
//
// The demo saves and reopens a session when changing hosts. A second example
// adds a generated group to a live selection and serves models through the host.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "./fixtures.mjs";

test("plot outlines show the editable box without changing its dimensions", async t => {
  const page = await openPage(t, "/test/plot-tests/session-spec/index.html");
  const box = page.locator(".comparison .board-box").first();
  const outline = () => box.evaluate(node => getComputedStyle(node).boxShadow);
  const inset = () => box.locator(".board-box-component").evaluate(node =>
    [node.offsetLeft, node.offsetTop, node.parentNode.clientWidth - node.offsetWidth]);
  const normal = await outline();
  assert.match(normal, /inset/);
  assert.deepEqual(await inset(), [10, 10, 20]);
  const bounds = await box.boundingBox();
  await box.hover();
  assert.notEqual(await outline(), normal);
  assert.deepEqual(await box.boundingBox(), bounds);

  await page.getByRole("button", { name: "Embedded" }).click();
  await page.locator('[data-mode="embedded"][aria-pressed="true"]').waitFor();
  await box.hover();
  assert.equal(await outline(), normal);
  assert.deepEqual(await inset(), [10, 10, 20]);
});

test("a session preserves the selected cases and dashboard positions across hosts", async t => {
  const page = await openPage(t, "/test/plot-tests/session-spec/index.html");

  async function checkCases(count) {
    await page.getByText(count + " of 29 cases", { exact: true }).waitFor();
    await page.waitForFunction(expected =>
      document.querySelectorAll(".point").length === expected &&
      document.querySelectorAll(".plot-series").length === expected, count);
    const ids = selector => page.locator(selector).evaluateAll(nodes =>
      nodes.map(node => node.__data__.itemId).sort());
    const profiles = await ids(".plot-series");
    assert.deepEqual(profiles, await ids(".point"));
    return profiles;
  }

  const positions = () => page.locator(".comparison .board > .board-box").evaluateAll(nodes =>
    nodes.map(node => [node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight]));
  const dashboard = [[0, 0, 440, 340], [460, 0, 500, 340]];
  const initial = await checkCases(16);
  assert.deepEqual(await positions(), dashboard);
  assert.equal(await page.locator(".board-top-right-container").count(), 2);

  await page.getByRole("button", { name: "All cases" }).click();
  const full = await checkCases(29);
  await page.getByRole("button", { name: "Embedded" }).click();
  await page.locator('[data-mode="embedded"][aria-pressed="true"]').waitFor();
  assert.deepEqual(await checkCases(29), full);
  assert.equal(await page.locator(".board-top-right-container").count(), 0);
  assert.equal(await page.locator(".gbrush .selection").isVisible(), false);

  await page.setViewportSize({ width: 500, height: 800 });
  await page.waitForFunction(() =>
    document.querySelector(".comparison .board").clientHeight === 656);
  const [first, second] = await positions();
  assert.deepEqual(second, [0, 336, first[2], 320]);
  await page.getByRole("button", { name: "Lower loss" }).click();
  assert.deepEqual(await checkCases(16), initial);

  await page.getByRole("button", { name: "Dashboard" }).click();
  await page.locator('[data-mode="dashboard"][aria-pressed="true"]').waitFor();
  assert.deepEqual(await checkCases(16), initial);
  assert.deepEqual(await positions(), dashboard);
  assert.equal(await page.locator(".board").count(), 2);
  assert.equal(await page.locator("canvas").count(), 0);
});

test("a PlotGroup keeps explicit plots and saves one template for selected cases", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main><aside></aside>");
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const reads = [];
    async function readAsset(url, signal) {
      reads.push(url);
      if (url === "./metadata.json") {
        const response = await fetch("/test/data/smoke/metaData.json", { signal });
        return response.text();
      }
      // Each selected item gets a fresh copy of the same self-contained test model.
      if (!/^\.\/items\/item_0[0-3]\/model\.glb$/.test(url)) {
        throw new Error("Unexpected model request " + url);
      }
      const response = await fetch("/test/plot-tests/markdown/assets/run_190.glb", { signal });
      return response.arrayBuffer();
    }

    const filterId = "cases";
    const property = "Average f";
    const [comparison] = await context.addSessionFromSpec({
      datasets: [{ id: "study", url: "./metadata.json" }],
      filters: [{ id: filterId, datasetId: "study" }],
      boards: [{
        id: "comparison",
        plots: [{
          type: "MetaDataHistogram",
          data: { filterId, property },
          state: { range: [0.7, 0.9] },
        }],
      }],
    }, { embedded: true, readAsset });
    comparison.make(document.querySelector("main"));

    const ctrl = {
      type: "GLTFViewer",
      data: { url: "./items/${itemId}/model.glb" },
      position: { width: 240, height: 220 },
      layout: { title: "Model ${itemId}" },
    };
    const board = await context.addBoardFromSpec({
      id: "detail",
      plots: [{
        type: "PlotGroup",
        data: { filterId },
        plots: [{ type: "MetaDataBarChart", data: { filterId, property: "Model type" } }],
        ctrl: structuredClone(ctrl),
      }],
    }, { embedded: true, readAsset });
    board.make(document.querySelector("aside"));

    const filter = context.getFilter(filterId);
    const dimId = filter.continuousProperties.indexOf(property);
    const select = range => {
      filter.requestSetContinuousFilterRange.state = { dimId, range, brushing: false };
    };
    const viewers = () => board.boxes[0].boxes
      .filter(box => box.component.componentType === "GLTFViewer");
    return { context, board, ctrl, reads, select, viewers };
  });

  async function models(expected) {
    await page.waitForFunction(({ fixture, expected }) => {
      const children = fixture.viewers();
      return children.length === expected && children.every(box => box.component.modelRoot);
    }, { fixture, expected });
    return fixture.evaluate(f => f.viewers()
      .map(box => ({ id: box.id, title: box.component.layout.title }))
      .sort((a, b) => a.title.localeCompare(b.title)));
  }

  const initial = await models(2);
  assert.equal(await page.locator("aside .dbslice-plot-box").count(), 1);
  assert.deepEqual(initial.map(model => model.title), ["Model item_00", "Model item_01"]);
  const requests = await fixture.evaluate(f => f.reads);
  assert.deepEqual(requests.sort(), [
    "./items/item_00/model.glb", "./items/item_01/model.glb", "./metadata.json",
  ]);
  await fixture.evaluate(f => f.select([0.82, 0.84]));
  assert.deepEqual(await models(1), [initial[1]]);
  const { spec, ctrl } = await fixture.evaluate(f => ({ spec: f.board.toSpec(), ctrl: f.ctrl }));
  assert.equal(spec.id, "detail");
  assert.deepEqual(spec.plots[0].ctrl, ctrl);
  assert.deepEqual(spec.plots[0].plots.map(plot => plot.type), ["MetaDataBarChart"]);
  assert.doesNotMatch(JSON.stringify(spec), /blob:|item_01|fetchData/);

  await fixture.evaluate(f => f.select([2, 3]));
  assert.deepEqual(await models(0), []);
  assert.equal(await page.locator("aside .key-label").count(), 2);
  assert.equal(await fixture.evaluate(f => f.reads.length), 3);
  await fixture.evaluate(f => f.context.dispose());
  assert.equal(await page.locator(".board, canvas").count(), 0);
});

test("out-of-order boards share profiles and load static models through the host", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main><aside></aside>");
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const reads = [];
    const files = new Map([
      ["case.glb", "/test/plot-tests/markdown/assets/run_190.glb"],
      ["field.tm3", "/test/data/item_00/f_plane_xmid.tm3"],
    ]);
    const filterId = "cases";
    const items = [{ itemId: 1, loss: 10 }, { itemId: 2, loss: 20 }];
    const series = items.map(({ itemId, loss }) => ({
      itemId, data: [{ x: 0, y: loss }, { x: 1, y: loss + 2 }],
    }));
    const blocks = [
      { type: "Board", id: "results", layout: { columns: 3 }, plots: [
        { type: "LineSeriesGL", data: { filterId } },
        { type: "GLTFViewer", data: { url: "case.glb", itemId: 2 } },
        { type: "TriMesh3D", data: { url: "field.tm3", itemId: 2 } },
      ] },
      { type: "Board", id: "controls", plots: [
        { type: "MetaDataHistogram", data: { filterId, property: "loss" }, state: { range: [12, 25] } },
        { type: "DimensionSliders", data: { sliders: [{ dimensionName: "time", step: 0.1 }] } },
      ] },
      { type: "Context", dimensions: [{ name: "time", value: 0.5 }],
        datasets: [{ id: "study", items, series }], filters: [{ id: filterId, datasetId: "study" }] },
    ];
    const [results, controls] = await context.addSessionFromSpec(blocks, {
      embedded: true,
      async readAsset(url, signal) {
        reads.push(url);
        return (await fetch(files.get(url), { signal })).arrayBuffer();
      },
    });
    results.make(document.querySelector("main"));
    controls.make(document.querySelector("aside"));
    const [lines, model, mesh] = results.boxes.map(box => box.component);
    return { context, lines, model, mesh, reads, original: blocks[0].plots };
  });
  await page.waitForFunction(({ lines, model, mesh }) =>
    lines.lineRenderer?.lines.length === 1 && model.modelRoot && mesh.meshRenderer?.meshes.length,
  fixture);
  assert.equal(await page.locator("canvas").count(), 1);
  assert.equal(await page.locator('input[type="range"]').inputValue(), "0.5");
  await fixture.evaluate(({ context }) => {
    const filter = context.getFilter("cases");
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [], brushing: false };
  });
  await page.waitForFunction(({ lines }) => lines.lineRenderer.lines.length === 2, fixture);
  const { reads, spec, original } = await fixture.evaluate(({ context, reads, original }) =>
    ({ reads, spec: context.toSpec(), original }));
  assert.deepEqual(reads.sort(), ["case.glb", "field.tm3"]);
  assert.deepEqual(spec.boards[0].plots, original);
  assert.deepEqual(spec.dimensions, [{ name: "time", value: 0.5 }]);
  await fixture.evaluate(({ context }) => context.dispose());
  assert.equal(await page.locator(".board, canvas").count(), 0);
});
