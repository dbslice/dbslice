// Drive all four WebGL plot types through the board and its real shared renderer.
//
// The mesh cut lies outside the surface so teardown can be tested independently
// of the intersection method.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, waitForModels } from "./fixtures.mjs";

test("the plot menu clears an existing canvas without requesting WebGL on an SVG board", async t => {
  const page = await openBoard(t, "/test/plot-tests/standalone/board.html");
  await page.locator(".scatter .point").first().waitFor();
  await page.evaluate(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    window.webglRequests = 0;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) {
        window.webglRequests++;
      }
      return getContext.call(this, type, ...args);
    };
  });

  const board = page.locator(".board");
  await board.dispatchEvent("click");
  await page.getByRole("heading", { name: "Add plot container" }).waitFor();
  assert.equal(await page.evaluate(() => window.webglRequests), 0);
  assert.equal(await page.locator("#dbslice-canvas").count(), 0);
  await page.locator(".modal .cancel").click();

  const clears = await board.evaluate(element => {
    const renderer = window.testContext.sharedState.services.renderer;
    const clear = renderer.clear.bind(renderer);
    let count = 0;
    renderer.clear = (...args) => {
      count++;
      return clear(...args);
    };
    element.click();
    return count;
  });
  assert.equal(clears, 1);
});

test("An SVG board acquires one shared canvas only when a WebGL plot mounts", async t => {
  const page = await openBoard(t, "/test/plot-tests/standalone/board.html");
  await page.locator(".scatter .point").first().waitFor();
  const canvas = page.locator("#dbslice-canvas");
  assert.equal(await canvas.count(), 0);
  await page.evaluate(() => {
    const context = window.testContext;
    context.resizeCanvas();
    const target = document.createElement("div");
    target.id = "models";
    document.body.append(target);
    window.models = context.addBoardFromJson({
      position: { targetId: target.id, width: 600, height: 250 },
      boxes: [0, 300].map(x => ({
        position: { x, y: 0, width: 300, height: 250 },
        component: { type: "GLTFViewer", data: {} },
      })),
    });
  });
  assert.equal(await canvas.count(), 0);
  const shared = await page.evaluate(() => {
    models.make();
    const [first, second] = models.boxes.map(box => box.component.renderer);
    return first === second && first === testContext.sharedState.services.renderer;
  });
  assert.ok(shared);
  assert.equal(await canvas.count(), 1);
  await page.setViewportSize({ width: 1040, height: 740 });
  await page.waitForFunction(() => {
    const canvas = document.getElementById("dbslice-canvas");
    return canvas.width === canvas.clientWidth * devicePixelRatio && canvas.clientWidth <= 1040;
  });
});

async function mountViewers(page) {
  return page.evaluateHandle(async () => {
    const { Plot } = await import("/build/dbslice.js");
    const host = document.createElement("div");
    host.id = "viewer-root";
    Object.assign(host.style, { position: "fixed", top: "0", left: "0" });
    document.body.append(host);

    const response = await fetch("/test/data/item_00/f_plane_xmid.tm3");
    const buffer = await response.arrayBuffer();
    const url = "/test/data/smoke/item_00/model.gltf";
    const series = [{ itemId: "a", data: [{ x: 0, y: 2 }, { x: 1, y: 3 }] }];
    const components = [
      { type: "GLTFViewer", data: { url } },
      {
        type: "LineSeriesGL",
        data: { series },
        layout: { cuts: [{ type: "x", dimensionName: "lineX", value: 0 }] },
      },
      {
        type: "TriMesh3D",
        data: buffer,
        layout: { cuts: [{ type: "x", dimensionName: "meshX", value: 10, dataStoreName: "cut" }] },
      },
      { type: "ExtractTilesViewer", data: { tiles: [{ tileId: "root", url }] } },
    ];
    const boxes = components.map((component, index) => ({
      position: { x: index * 350, y: 0, width: 300, height: 230, margin: 0 },
      component,
      boxes: [],
    }));
    const board = window.testContext.addBoardFromJson({
      position: { targetId: host.id, width: 1400, height: 400 },
      boxes,
    });

    const renderer = window.testContext.sharedState.services.renderer;
    const draws = new Map();
    const render = renderer.render.bind(renderer);
    renderer.render = (scene, camera) => {
      draws.set(scene, (draws.get(scene) ?? 0) + 1);
      return render(scene, camera);
    };
    board.make();
    const plots = board.boxes.map((box) => box.component);
    const events = board.sharedState.events.webgl.render;
    return { board, plots, events, draws, Plot, buffer, series };
  });
}

test("WebGL plots resize, clear, restore and release their surfaces on the shared canvas", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const fixture = await mountViewers(page);
  const ready = ({ plots, draws }) => {
    const [model, lines, mesh, tiles] = plots;
    return model.modelRoot && lines.lineRenderer?.lines.length && mesh.meshRenderer?.meshes.length &&
      tiles.tileManager?.tiles.size && plots.every((plot) => draws.get(plot.scene) > 0);
  };
  await page.waitForFunction(ready, fixture);
  assert.equal(await fixture.evaluate(({ plots }) =>
    plots.every(plot => plot.controls.enableDamping === false)), true);

  const before = await fixture.evaluate(({ plots, events, Plot }) => {
    const [, lines, mesh] = plots;
    return {
      shared: plots.every((p) => p.make === Plot.prototype.make && p.update === Plot.prototype.update),
      observers: events.observers.filter((entry) => entry.data).length,
      vertices: mesh.meshRenderer.surfaces[0].nVerts,
      cut: lines.cuts[0].value,
    };
  });
  assert.deepEqual(before, { shared: true, observers: 4, vertices: 441, cut: 0 });

  const resized = await fixture.evaluate(async ({ board, plots, events }) => {
    const unchanged = [];
    for (const box of board.boxes) {
      const plot = box.component;
      const controls = plot.controls;
      const subscriptions = plot.subscriptions.length;
      const overlay = plot.overlay.node();
      const width = overlay.width.baseVal.value;
      const area = plot.plotAreaSel.node();
      const areaWidth = area.clientWidth;
      plot.make();
      box.width += 35;
      box.update();
      await plot.update();
      unchanged.push(
        controls === plot.controls && subscriptions === plot.subscriptions.length &&
        area.clientWidth === areaWidth + 35 && overlay.width.baseVal.value === width + 35 &&
        document.getElementById(plot.id).querySelectorAll(".svg-overlay").length === 1
      );
    }
    return {
      unchanged,
      observers: events.observers.filter((entry) => entry.data).length,
      axes: plots[1].overlay.selectAll(".axis-x, .axis-y").size(),
    };
  });
  assert.deepEqual(resized, { unchanged: [true, true, true, true], observers: 4, axes: 2 });

  const empty = await fixture.evaluate(async ({ plots, draws }) => {
    const [model, lines, mesh, tiles] = plots;
    model.data = {};
    lines.data = { series: [] };
    mesh.data = new ArrayBuffer(0);
    tiles.data = { tiles: [] };
    draws.clear();
    await Promise.all(plots.map((plot) => plot.update()));
    return {
      model: model.modelRoot,
      lines: lines.lineRenderer.lines.length,
      cuts: lines.lineRenderer.cutLineMeshes.size,
      axes: lines.overlay.selectAll(".axis-x, .axis-y").size(),
      meshes: mesh.meshRenderer.meshes.length,
      texture: mesh.meshRenderer.textureLUT,
      tiles: tiles.tileManager.tiles.size,
      inlineDraws: draws.size,
    };
  });
  assert.deepEqual(empty, {
    model: null, lines: 0, cuts: 0, axes: 0, meshes: 0, texture: null, tiles: 0, inlineDraws: 0,
  });
  await page.waitForFunction(({ plots, draws }) => plots.every((p) => draws.has(p.scene)), fixture);

  await fixture.evaluate(async ({ plots, series, buffer, draws }) => {
    const [model, lines, mesh, tiles] = plots;
    const url = "/test/data/smoke/item_01/model.gltf";
    model.data = { url };
    lines.data = { series: [...series, { ...series[0], itemId: "b" }] };
    mesh.data = buffer.slice(0);
    tiles.data = { tiles: [{ tileId: "next", url }] };
    draws.clear();
    await Promise.all(plots.map((plot) => plot.update()));
  });
  await page.waitForFunction(ready, fixture);

  const end = await fixture.evaluate(async ({ board, plots, events }) => {
    const [, lines, mesh, tiles] = plots;
    const restored = [
      lines.lineRenderer.lines.length,
      lines.lineRenderer.cutLineMeshes.size,
      tiles.tileManager.tiles.has("next"),
    ];
    const scheduler = board.sharedState.services.scheduler;
    mesh.scheduleCutEvaluation("meshX");
    const queued = scheduler.jobs.size;
    for (const plot of plots) {
      plot.requestUpdate();
      plot.removePlot();
    }
    await new Promise(requestAnimationFrame);
    return {
      restored, queued,
      jobs: scheduler.jobs.size,
      observers: events.observers.filter((entry) => entry.data).length,
      elements: document.getElementById(board.id).querySelectorAll(".board-box").length,
      released: plots.every((p) => p.removed && !p.scene && !p.controls &&
        !p.subscriptions.length && !p.renderer && !p.overlay && p._pendingFrame === null),
      published: mesh.contextState.derivedData.some((store) => store.name === "cut"),
    };
  });
  assert.deepEqual(end, {
    restored: [2, 1, true], queued: 1, jobs: 0, observers: 0, elements: 0,
    released: true, published: false,
  });
});
