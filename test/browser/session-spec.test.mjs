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

test("an inline histogram reopens its brush without publishing a private filter", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent('<!doctype html><main style="width: 540px"></main>');
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const { type, property, items } = await (await fetch("/test/fixtures/hub-loss-29.json")).json();
    // A note on one case must survive saving without becoming a required column.
    items[0].note = "Reference case";
    const plot = { type, data: { property, items }, state: { range: [] } };
    const original = structuredClone(plot);
    const context = new Context();
    const board = await context.addBoardFromSpec({ id: "loss", plots: [plot] });
    board.make(document.querySelector("main"));
    await board.boxes[0].component.update();
    return { Context, context, plot, original, filter: board.boxes[0].component.filter };
  });

  const area = await page.locator(".gbrush .overlay").boundingBox();
  const y = area.y + area.height / 2;
  await page.mouse.move(area.x + area.width * 0.01, y);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.58, y, { steps: 4 });
  await page.mouse.up();

  const result = await fixture.evaluate(async ({ Context, context, plot, original, filter }) => {
    const saved = context.toSpec();
    const selected = filter.itemIdsInFilter.state.itemIds;
    context.dispose();
    const listeners = [filter.itemIdsInFilter, filter.highlightItemIds].map(e => e.observers.length);

    const next = new Context();
    const [board] = await next.addSessionFromSpec(JSON.stringify(saved), { embedded: true });
    board.make(document.querySelector("main"));
    const histogram = board.boxes[0].component;
    await histogram.update();
    const drawn = histogram.plotAreaSel.selectAll(".bar").data().flat().map(row => row.itemId);
    const brush = document.querySelector(".gbrush .selection").getBoundingClientRect();
    const reopened = next.toSpec();
    next.dispose();
    return { saved, selected, listeners, plot, original, drawn, reopened, brushWidth: brush.width };
  });
  assert.deepEqual(result.plot, result.original);
  assert.deepEqual(result.listeners, [0, 0]);
  assert.deepEqual(result.saved.datasets, []);
  assert.deepEqual(result.saved.filters, []);
  assert.deepEqual(result.saved.boards[0].plots[0].data, result.original.data);
  assert.deepEqual(result.reopened, result.saved);
  assert.equal(result.selected.length, 16);
  assert.deepEqual(result.drawn.sort(), result.selected.sort());
  assert.ok(result.brushWidth > 0);
  assert.equal(await page.locator(".board, .gbrush").count(), 0);
});

test("a private bar chart distinguishes a string key from the same number", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.addStyleTag({ path: "src/style/dbslice.css" });
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const items = [{ itemId: 1, tag: 7 }, { itemId: 2, tag: "7" }];
    const board = await context.addBoardFromSpec({
      id: "typed",
      plots: [{ type: "MetaDataBarChart", data: { items, property: "tag" } }],
    }, { embedded: true });
    board.make(document.querySelector("main"));
    return { context, plot: board.boxes[0].component };
  });
  const bars = page.locator(".bar-row");
  await bars.nth(1).waitFor();
  const keys = await bars.evaluateAll(rows => rows.map(row => row.__data__.key));
  assert.deepEqual(keys, [7, "7"]);
  await bars.nth(1).locator("rect").click();
  const result = await fixture.evaluate(({ context, plot }) => {
    const spec = context.toSpec();
    const ids = plot.filter.itemIdsInFilter.state.itemIds;
    context.dispose();
    return { spec, ids };
  });
  assert.deepEqual(result.ids, [2]);
  assert.deepEqual(result.spec.boards[0].plots[0].state, { selectedKeys: ["7"] });
  assert.deepEqual(result.spec.filters, []);
});

test("a rejected plot edit leaves a session saveable and the form open", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.addStyleTag({ path: "src/style/dbslice.css" });
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const items = [{ itemId: 1, x: 1, y: 2 }, { itemId: 2, x: 2, y: 1 }];
    const board = await context.addBoardFromSpec({
      id: "editable",
      datasets: [{ id: "table", items }],
      filters: [{ id: "cases", datasetId: "table" }],
      plots: [{ type: "PlotGroup", layout: { filterId: "cases", icons: ["add"] } }],
    }, { embedded: true });
    board.make(document.querySelector("main"));
    return context;
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const before = await fixture.evaluate(context => context.toSpec());
  await button("Add plot").click();
  await button("Rank correlation").click();
  await button("Make plot").click();
  assert.match(await page.getByRole("alert").textContent(), /inputProperties/);
  assert.deepEqual(await fixture.evaluate(context => context.toSpec()), before);
  await page.locator(".dropdown-container select").selectOption("y");
  await page.locator('input[value="x"]').check();
  await button("Make plot").click();
  await page.locator(".keyLabel").waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  const data = await fixture.evaluate(async context => {
    const saved = context.toSpec();
    const next = new context.constructor();
    context.dispose();
    await next.addSessionFromSpec(saved);
    const plot = next.toSpec().boards[0].plots[0].plots[0];
    next.dispose();
    return plot.data;
  });
  assert.deepEqual(data, { filterId: "cases", outputProperty: "y", inputProperties: ["x"] });
});

test("inline profiles follow a brush while source reads and generated viewers wait for release", async t => {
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
        const { data: items } = await response.json();
        const series = items.map(({ itemId }) => ({ itemId, data: [{ x: 0, y: 1 }, { x: 1, y: 2 }] }));
        return { items, series };
      }
      if (/^\.\/items\/item_0[0-3]\/line\.json$/.test(url)) {
        const response = await fetch(url.replace("./items", "/test/data/smoke"), { signal });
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
      datasets: [{ id: "study", url: "./metadata.json", sources: [{
        id: "profiles", type: "lineSeries", urlTemplate: "./items/${itemId}/line.json",
        transform: "lineSeriesFromLines",
      }] }],
      filters: [{ id: filterId, datasetId: "study" }],
      boards: [{
        id: "comparison", layout: { columns: 3 },
        plots: [
          { type: "MetaDataHistogram", data: { filterId, property }, state: { range: [0.7, 0.9] } },
          { type: "LineSeries", data: { filterId } },
          { type: "LineSeries", data: { filterId, sourceId: "profiles" } },
        ],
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
    const select = (range, brushing = false) => {
      filter.requestSetContinuousFilterRange.state = { dimId, range, brushing };
    };
    const viewers = () => board.boxes[0].boxes
      .filter(box => box.component.componentType === "GLTFViewer");
    const profiles = index => comparison.boxes[index].component.plotAreaSel
      .selectAll(".plot-series").data().map(row => row.itemId).sort();
    return { context, board, ctrl, reads, select, viewers, profiles };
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
  await page.waitForFunction(f => f.profiles(1).length === 2 && f.profiles(2).length === 2, fixture);
  assert.equal(await page.locator("aside .dbslice-plot-box").count(), 1);
  assert.deepEqual(initial.map(model => model.title), ["Model item_00", "Model item_01"]);
  const requests = await fixture.evaluate(f => f.reads);
  assert.deepEqual(requests.sort(), [
    "./items/item_00/line.json", "./items/item_00/model.glb",
    "./items/item_01/line.json", "./items/item_01/model.glb", "./metadata.json",
  ]);
  const distance = await fixture.evaluate(f => {
    const viewer = f.viewers().find(box => box.component.itemId === "item_01").component;
    viewer.camera.position.lerp(viewer.controls.target, 0.25);
    viewer.controls.update();
    f.select([0.82, 0.84], true);
    return viewer.controls.getDistance();
  });
  await page.waitForFunction(f => f.profiles(1).length === 1, fixture);
  assert.deepEqual(await fixture.evaluate(f => f.profiles(1)), ["item_01"]);
  assert.deepEqual(await fixture.evaluate(f => f.profiles(2)), ["item_00", "item_01"]);
  assert.deepEqual(await models(2), initial);
  assert.equal(await fixture.evaluate(f => f.reads.length), requests.length);

  await fixture.evaluate(f => f.select([0.82, 0.84]));
  assert.deepEqual(await models(1), [initial[1]]);
  await page.waitForFunction(f => f.profiles(2).length === 1, fixture);
  assert.deepEqual(await fixture.evaluate(f => f.profiles(2)), ["item_01"]);
  assert.equal(await fixture.evaluate(f => f.viewers()[0].component.controls.getDistance()), distance);
  const { spec, ctrl } = await fixture.evaluate(f => ({ spec: f.board.toSpec(), ctrl: f.ctrl }));
  assert.equal(spec.id, "detail");
  assert.deepEqual(spec.plots[0].ctrl, ctrl);
  assert.deepEqual(spec.plots[0].plots.map(plot => plot.type), ["MetaDataBarChart"]);
  assert.doesNotMatch(JSON.stringify(spec), /blob:|item_01|fetchData/);

  await fixture.evaluate(f => f.select([2, 3]));
  assert.deepEqual(await models(0), []);
  assert.equal(await page.locator("aside .key-label").count(), 2);
  assert.equal(await fixture.evaluate(f => f.reads.filter(url => url.endsWith(".glb")).length), 2);
  await fixture.evaluate(f => f.context.dispose());
  assert.equal(await page.locator(".board, canvas").count(), 0);
});

test("generated viewers follow separate times and a shared station without losing their cameras", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const items = [{ itemId: "A", loss: 1 }, { itemId: "B", loss: 2 }];
    const dimensions = {
      time: { min: 0, max: 500, step: 1 },
      station: { min: 0, max: 20, step: 1 },
    };
    const sources = [
      { id: "mach", type: "triMesh", urlTemplate: "${itemId}/${time}_${station}.tm3", dimensions },
      { id: "model", type: "gltf", urlTemplate: "${itemId}/${time}_${station}.glb", dimensions },
    ];
    const section = time => ({
      type: "PlotGroup",
      data: { filterId: "cases" },
      ctrl: {
        type: "TriMesh3D",
        data: { sourceId: "mach", dimensions: { time, station: "station" } },
      },
    });
    const reference = {
      type: "PlotGroup",
      data: { datasetId: "study", itemIds: ["B"] },
      ctrl: {
        type: "GLTFViewer",
        layout: { cameraSync: false },
        data: { sourceId: "model", dimensions: { time: 100, station: "station" } },
      },
    };
    const reads = [];
    const [board] = await context.addSessionFromSpec({
      datasets: [{ id: "study", items, sources }],
      filters: [{ id: "cases", datasetId: "study", state: [{ property: "loss", range: [1, 1] }] }],
      dimensions: [
        { name: "timeA", value: 100 },
        { name: "timeB", value: 250 },
        { name: "station", value: 5 },
      ],
      boards: [{
        id: "comparison",
        layout: { columns: 3 },
        plots: [section("timeA"), section("timeB"), reference],
      }],
    }, {
      embedded: true,
      async readAsset(url, signal) {
        reads.push(url);
        const path = url.endsWith(".tm3")
          ? "/test/data/item_00/f_plane_xmid.tm3"
          : "/test/plot-tests/markdown/assets/run_190.glb";
        return (await fetch(path, { signal })).arrayBuffer();
      },
    });
    board.make(document.querySelector("main"));
    const [timeA, timeB, referenceGroup] = board.boxes;
    const groups = { timeA, timeB, reference: referenceGroup };
    const viewer = role => groups[role].boxes[0]?.component;
    const set = (name, value) => context.setDimension({
      name,
      dimensionState: { value, brushing: false },
    });
    const select = range => {
      const filter = context.getFilter("cases");
      filter.requestSetContinuousFilterRange.state = { dimId: 0, range, brushing: false };
    };

    // Wait for each replacement to reach its renderer, including asynchronous GLB parsing.
    const scene = role => {
      const plot = viewer(role);
      return plot?.modelRoot ?? plot?.meshRenderer?.tm3;
    };
    const previousScenes = {};
    const changed = role => {
      const current = scene(role);
      return current && current !== previousScenes[role];
    };
    const checkpoint = () => {
      for (const role of Object.keys(groups)) {
        previousScenes[role] = scene(role);
      }
      return reads.splice(0).sort();
    };
    const cameras = () => [viewer("timeA").camera.zoom, viewer("reference").controls.getDistance()];
    return { context, viewer, set, select, changed, checkpoint, cameras };
  });

  async function checkUpdates(roles, expected) {
    await page.waitForFunction(({ f, roles }) => roles.every(f.changed), { f: fixture, roles });
    const requests = await fixture.evaluate(f => f.checkpoint());
    assert.deepEqual(requests, expected.sort());
  }

  const allViewers = ["timeA", "timeB", "reference"];
  await checkUpdates(allViewers, ["A/100_5.tm3", "A/250_5.tm3", "B/100_5.glb"]);
  const cameras = await fixture.evaluate(f => {
    const mesh = f.viewer("timeA");
    mesh.camera.zoom = 2;
    mesh.camera.updateProjectionMatrix();
    const model = f.viewer("reference");
    model.camera.position.lerp(model.controls.target, 0.25);
    model.controls.update();
    f.set("timeA", 120);
    return f.cameras();
  });
  await checkUpdates(["timeA"], ["A/120_5.tm3"]);
  await fixture.evaluate(f => f.set("station", 6));
  await checkUpdates(allViewers, ["A/120_6.tm3", "A/250_6.tm3", "B/100_6.glb"]);
  assert.deepEqual(await fixture.evaluate(f => f.cameras()), cameras);

  await fixture.evaluate(f => f.select([3, 4]));
  await page.waitForFunction(f => !f.viewer("timeA") && !f.viewer("timeB"), fixture);
  await fixture.evaluate(f => {
    f.set("timeB", 300);
    f.select([2, 2]);
  });
  await checkUpdates(["timeA", "timeB"], ["B/120_6.tm3", "B/300_6.tm3"]);
  await fixture.evaluate(f => f.context.dispose());
});

test("pinning a viewer group keeps typed IDs and its highlight binding on reopening", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.addStyleTag({ path: "src/style/dbslice.css" });
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const items = [{ itemId: 7, x: 1 }, { itemId: "7", x: 2 }];
    const filters = ["first", "second"].map(id => ({ id, datasetId: "study" }));
    const spec = {
      datasets: [{ id: "study", items }], filters,
      boards: [{ id: "models", plots: [{
        type: "PlotGroup", data: { filterId: "first" }, layout: { icons: ["filter"] },
        ctrl: {
          type: "GLTFViewer", data: { url: "./${itemId}.glb" }, layout: { highlightItems: true },
        },
      }] }],
    };
    async function open(input) {
      const context = new Context();
      const [board] = await context.addSessionFromSpec(input, {
        embedded: true,
        readAsset: async (url, signal) => {
          const file = await fetch("/test/plot-tests/markdown/assets/run_190.glb", { signal });
          return file.arrayBuffer();
        },
      });
      board.make(document.querySelector("main"));
      return { context, group: board.boxes[0] };
    }
    return { open, ...await open(spec) };
  });
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Select items").click();
  await button("second").click();
  await button("Select items").click();
  await page.locator(".checkbox label").first().click();
  await button("Apply").click();
  const reopened = await fixture.evaluateHandle(async ({ open, context }) => {
    const saved = context.toSpec();
    context.dispose();
    return open(saved);
  });
  await page.waitForFunction(({ group }) =>
    group.boxes.length === 1 && !!group.boxes[0].component.modelRoot, reopened);
  const result = await reopened.evaluate(({ context, group }) => {
    const filter = context.getFilter("second");
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [1, 1] };
    filter.highlightItemIds.state = { itemIds: ["7"] };
    const viewer = group.boxes[0].component;
    const data = {
      pinned: group.component.itemSelection.itemIds,
      dataset: group.component.itemSelection.datasetId,
      highlight: viewer.highlightFilter?.id,
      outline: viewer.element.style.outlineWidth,
    };
    context.dispose();
    return data;
  });
  assert.deepEqual(result, { pinned: ["7"], dataset: "study", highlight: "second", outline: "4px" });
});

test("SVG and WebGL profiles read a named source for the selected cases only", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const items = [{ itemId: "A", loss: 10 }, { itemId: "B", loss: 20 }];
    const source = {
      id: "exitLoss", type: "lineSeries", urlTemplate: "./items/${itemId}/profile.json",
      transform: "lineSeriesFromLines",
    };
    const data = { filterId: "cases", sourceId: "exitLoss" };
    const reads = [];
    const [board] = await context.addSessionFromSpec({
      datasets: [{ id: "study", items, sources: [source] }],
      filters: [{ id: "cases", datasetId: "study", state: [{ property: "loss", range: [10, 10] }] }],
      boards: [{ id: "profiles", plots: [{ type: "LineSeries", data }, { type: "LineSeriesGL", data }] }],
    }, {
      embedded: true,
      readAsset(url, signal) {
        signal.throwIfAborted();
        reads.push(url);
        const { loss } = items.find(row => url === "./items/" + row.itemId + "/profile.json");
        return [{ x: 0, y: loss }, { x: 1, y: loss + 1 }];
      },
    });
    board.make(document.querySelector("main"));
    const gl = board.boxes[1].component;
    const select = range => {
      context.getFilter("cases").requestSetContinuousFilterRange.state = { dimId: 0, range };
    };
    return { context, gl, reads, select };
  });

  async function checkProfiles(expected) {
    await page.waitForFunction(({ fixture, count }) =>
      document.querySelectorAll(".plot-series").length === count &&
      fixture.gl.lineRenderer?.lines.length === count, { fixture, count: expected.length });
    const profiles = await fixture.evaluate(({ gl }) => {
      const sample = profile => [profile.itemId, profile.data[0].y];
      return [
        Array.from(document.querySelectorAll(".plot-series"), node => sample(node.__data__)).sort(),
        gl.lineRenderer.lines.map(line => sample(line.userData.seriesData)).sort(),
      ];
    });
    assert.deepEqual(profiles, [expected, expected]);
  }

  await checkProfiles([["A", 10]]);
  await fixture.evaluate(f => f.select([30, 40]));
  await checkProfiles([]);
  assert.deepEqual(await fixture.evaluate(f => [...new Set(f.reads)]), ["./items/A/profile.json"]);
  await fixture.evaluate(f => f.select([]));
  await checkProfiles([["A", 10], ["B", 20]]);
  const spec = await fixture.evaluate(({ context }) => context.toSpec());
  for (const plot of spec.boards[0].plots) {
    assert.deepEqual(plot.data, { filterId: "cases", sourceId: "exitLoss" });
  }
  await fixture.evaluate(({ context }) => context.dispose());
});

test("CSV snapshots keep distinct lines and highlight a typed case in SVG and WebGL", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  const result = await page.evaluate(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const items = [
      { itemId: 7, label: "Run", region: "hub", loss: 10 },
      { itemId: "7", label: "Run", region: "tip", loss: 20 },
    ];
    const source = {
      id: "snapshots",
      type: "lineSeries",
      urlTemplate: "${itemId}.csv",
      transform: "lineSeriesFromTimeSnapshotCsv",
      config: { yProperty: "span", cProperty: "region" },
    };
    const data = { filterId: "cases", sourceId: "snapshots" };
    const [board] = await context.addSessionFromSpec({
      datasets: [{ id: "study", items, sources: [source] }],
      filters: [{ id: "cases", datasetId: "study" }],
      boards: [{
        id: "profiles",
        plots: [{ type: "LineSeries", data }, { type: "LineSeriesGL", data }],
      }],
    }, { embedded: true, readAsset: () => "span,10,2\n0,5,3\n1,6,4" });
    board.make(document.querySelector("main"));
    const [svg, gl] = board.boxes.map(box => box.component);
    const filter = context.getFilter("cases");
    const paths = () => [...document.querySelectorAll(".plot-series .line")];
    const draw = async (range, brushing = false) => {
      if (range) {
        filter.requestSetContinuousFilterRange.state = { dimId: 0, range, brushing };
      }
      await Promise.all([svg.update(), gl.update()]);
      // Order the cases consistently, keeping the original step order within each case.
      const samples = profiles => profiles.sort((a, b) => a.cKey.localeCompare(b.cKey))
        .map(row => [row.itemId, row.cKey, row.label, row.data[0].x]);
      return [
        samples(paths().map(path => path.__data__)),
        samples(gl.lineRenderer.lines.map(line => line.userData.seriesData)),
      ];
    };

    const initial = await draw();
    const original = paths().map(path => [path, path.__data__]);
    const target = paths().find(path => path.__data__.itemId === 7);
    target.dispatchEvent(new MouseEvent("mouseover"));
    const highlighted = [
      filter.highlightItemIds.state.itemIds,
      paths().filter(path => path.style.strokeWidth === "4px").map(path => path.__data__.itemId),
      gl.lineRenderer.lines.filter(line => line.material.linewidth > gl.layout.lineWidth)
        .map(line => line.userData.seriesData.itemId),
    ];
    target.dispatchEvent(new MouseEvent("mouseout"));
    const preview = await draw([10, 10], true);
    const retained = original.every(([path, row]) => path.isConnected && path.__data__ === row);
    const selected = await draw([10, 10]);
    const empty = await draw([30, 40]);
    const restored = await draw([]);
    context.dispose();
    return { initial, highlighted, preview, retained, selected, empty, restored };
  });

  const hub = [[7, "hub", "Run | iStep=2", 3], [7, "hub", "Run | iStep=10", 5]];
  const all = [...hub, ["7", "tip", "Run | iStep=2", 3], ["7", "tip", "Run | iStep=10", 5]];
  assert.deepEqual(result.initial, [all, all]);
  assert.deepEqual(result.highlighted, [[7], [7, 7], [7, 7]]);
  assert.deepEqual(result.preview, [all, all]);
  assert.ok(result.retained);
  assert.deepEqual(result.selected, [hub, hub]);
  assert.deepEqual(result.empty, [[], []]);
  assert.deepEqual(result.restored, [all, all]);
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
