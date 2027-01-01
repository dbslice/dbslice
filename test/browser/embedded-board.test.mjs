// Embedded boards share the dashboard lifecycle but leave placement and page
// scrolling to the surrounding document.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "./fixtures.mjs";

async function report(t) {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent(`<!doctype html>
    <main style="width: 820px"><div class="host"></div></main>
    <p style="height: 1500px">The report continues below the plots.</p>`);
  return page;
}

test("embedded plots reflow in place and retain the linked brush and page scroll", async t => {
  const page = await report(t);
  const fixture = await page.evaluateHandle(async () => {
    const { Context, Dataset } = await import("/build/dbslice.js");
    const context = new Context({ idPrefix: "note" });
    const { property, items } = await (await fetch("/test/fixtures/hub-loss-29.json")).json();
    const dataset = new Dataset({ data: items });
    dataset.applyOptions();
    context.addDataset(dataset);
    const filter = dataset.createFilter();
    context.addFilter(filter);
    const filterId = filter.id;
    const board = context.addBoardFromJson({
      options: { embedded: true, layout: { columns: 2, gap: 20, height: 260 } },
      boxes: [
        {
          component: {
            type: "MetaDataHistogram",
            data: { property, filterId },
            layout: { title: "Hub loss", icons: ["remove"] },
          },
        },
        {
          component: {
            type: "MetaDataScatter",
            data: { filterId, xProperty: property, yProperty: property },
          },
        },
      ],
    });
    const target = document.querySelector(".host");
    board.make(target);
    target.click();
    return { context, board, target, filter, plot: board.boxes[0].component };
  });
  const board = page.locator("#note-board-0");
  await board.locator(".gbrush .overlay").waitFor();
  assert.equal(await board.locator(".point").count(), 29);
  assert.equal(await board.locator(".modal, .board-top-right-container").count(), 0);
  assert.equal(await board.locator(".plot-icon").count(), 1);
  assert.equal(await board.locator('[class$="-drag"]').count(), 0);
  assert.equal(await board.locator(".plot-title").textContent(), "Hub loss");

  const boxes = () => fixture.evaluate(({ board }) =>
    board.boxes.map(box => [box.x, box.y, box.width, box.height]));
  assert.deepEqual(await boxes(), [[0, 0, 400, 260], [420, 0, 400, 260]]);
  const area = await board.locator(".gbrush .overlay").boundingBox();
  const y = area.y + area.height / 2;
  await page.mouse.move(area.x + area.width * 0.01, y);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.58, y, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll(".point").length === 16);
  const selection = board.locator(".gbrush .selection");
  const original = await selection.boundingBox();
  const brush = await fixture.evaluateHandle(({ plot }) => ({
    renderer: plot.histogramRenderer,
    range: plot.filter.continuousFilterSelectedRanges[plot.dimId].slice(),
  }));

  await page.locator("main").evaluate(node => { node.style.width = "480px"; });
  await page.waitForFunction(() => document.querySelector(".board").clientHeight === 540);
  assert.deepEqual(await boxes(), [[0, 0, 480, 260], [0, 280, 480, 260]]);
  assert.ok((await selection.boundingBox()).width > original.width);
  const state = await fixture.evaluate(({ plot, board }, saved) => ({
    samePlot: plot === board.boxes[0].component && saved.renderer === plot.histogramRenderer,
    range: plot.filter.continuousFilterSelectedRanges[plot.dimId],
  }), brush);
  assert.equal(state.samePlot, true);
  assert.deepEqual(state.range, await brush.evaluate(saved => saved.range));
  assert.equal(await board.locator(".point").count(), 16);

  // The scatter normally consumes wheel events for its own zoom.
  const zoom = board.locator(".zoom-area");
  const point = board.locator(".point").first();
  const initial = await point.getAttribute("cx");
  await zoom.hover({ force: true });
  await page.mouse.wheel(0, 100);
  await page.waitForFunction(() => window.scrollY > 0);
  assert.equal(await point.getAttribute("cx"), initial);
  await zoom.dispatchEvent("wheel", { deltaY: -200, shiftKey: true });
  assert.notEqual(await point.getAttribute("cx"), initial);

  await board.getByRole("button", { name: "Remove plot" }).click();
  assert.deepEqual(await boxes(), [[0, 0, 480, 260]]);
  assert.equal(await board.locator(".gbrush, .plot-icons, .modal").count(), 0);
  assert.equal(await board.locator(".point").count(), 16);

  const removed = await fixture.evaluate(({ context, board, target, filter }) => {
    board.remove();
    const probe = document.createElement("div");
    target.append(probe);
    let received = false;
    probe.addEventListener("wheel", () => { received = true; });
    probe.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    const listeners = filter.itemIdsInFilter.observers.length;
    context.dispose();
    return { id: target.getAttribute("id"), className: target.className, listeners, received };
  });
  assert.deepEqual(removed, { id: null, className: "host", listeners: 0, received: true });
});

test("embedded groups open only the plot actions requested by the author", async t => {
  const page = await report(t);
  await page.addStyleTag({ path: "src/style/dbslice.css" });
  const fixture = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const items = [{ itemId: 1, loss: 1 }, { itemId: 2, loss: 2 }];
    const board = await context.addBoardFromSpec({
      id: "study",
      datasets: [{ id: "stator", items }],
      filters: [{ id: "all", datasetId: "stator" }, { id: "subset", datasetId: "stator" }],
      plots: [{
        type: "PlotGroup",
        layout: { icons: ["add", "filter"], filterId: "all" },
      }],
    }, { embedded: true });
    board.make(document.querySelector(".host"));
    return { context, board };
  });

  const button = name => page.getByRole("button", { name, exact: true });
  assert.equal(await page.locator(".modal, .board-top-right-container").count(), 0);
  await button("Add plot").click();
  await button("Histogram").click();
  await button("Make plot").click();
  await page.locator(".gbrush").waitFor();
  const child = () => fixture.evaluate(({ board }) => board.toSpec().plots[0].plots?.[0]);
  assert.deepEqual((await child()).data, { filterId: "all", property: "loss" });

  await button("Select items").click();
  await button("subset").click();
  assert.equal((await child()).data.filterId, "subset");
  assert.equal(await page.locator(".modal").count(), 1);
  await button("Remove plot").click();
  assert.equal(await child(), undefined);
  assert.equal(await page.locator(".plot-icon").count(), 2);
  assert.equal(await page.locator('[class$="-drag"], .board-top-right-container').count(), 0);
  await button("Add plot").click();
  await fixture.evaluate(({ context }) => context.dispose());
  assert.equal(await page.locator(".modal, .plot-icon").count(), 0);
});

test("a single embedded box fills its host and preserves nested layout through reopening", async t => {
  const page = await report(t);
  const mounted = await page.evaluateHandle(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const target = document.querySelector(".host");
    target.id = "plot";
    target.style.width = "50%";
    target.parentNode.hidden = true;
    const board = context.addBoardFromJson({
      options: { embedded: true, layout: { columns: 3, gap: 0, height: 280 } },
      boxes: [{
        position: { widthPerCent: 30 },
        boxes: [{ position: { widthPerCent: 60, heightPerCent: 50 } }],
      }],
    });
    board.make(target);
    target.parentNode.hidden = false;
    return { context, board, target };
  });
  await page.locator(".board-box .board-box").waitFor();
  const saved = await mounted.evaluate(({ context, board, target }) => {
    const boxes = board.getAllBoxes.map(box => [box.width, box.height, box.fixed]);
    const saved = board.toJson();
    const parent = target.parentNode;
    target.remove();
    context.removeBoard(board);
    const released = target.childElementCount === 0;
    parent.style.width = "1000px";
    parent.append(target);
    const reopened = context.addBoardFromJson(saved);
    reopened.make();
    const after = reopened.getAllBoxes.map(box => [box.width, box.height, box.fixed]);
    return { boxes, after, mode: reopened.embedded, height: target.clientHeight, released };
  });
  assert.deepEqual(saved, {
    boxes: [[410, 280, true], [246, 140, true]],
    after: [[500, 280, true], [300, 140, true]],
    mode: true,
    height: 280,
    released: true,
  });
});

test("a fixed dashboard still offers its toolbar, background menu and editable boxes", async t => {
  const page = await report(t);
  await page.evaluate(async () => {
    const { Context } = await import("/build/dbslice.js");
    const board = new Context().addBoardFromJson({
      options: { fixed: true, width: 600 },
      boxes: [{ position: { width: 250, height: 200 } }],
    });
    const target = document.querySelector(".host");
    board.make(target);
    target.click();
  });
  assert.equal(await page.locator(".board-top-right-container").count(), 1);
  assert.equal(await page.locator(".board-box-right-drag").count(), 1);
  await page.getByRole("heading", { name: "Add plot container" }).waitFor();
});

test("embedded boards allocate once on mount and respect the manager's lifetime", async t => {
  const page = await report(t);
  const result = await page.evaluate(async () => {
    const { Context, Board, Box, GLTFViewer, WebGLManager } = await import("/build/dbslice.js");
    const target = document.querySelector(".host");
    const owned = new Context({ idPrefix: "left" });
    const viewer = new GLTFViewer.Component();
    const board = owned.addBoard({ embedded: true, boxes: [new Box({ component: viewer })] });
    const lazy = owned.webgl.existingRenderer === null;
    board.make(target);
    const ids = [target.id, board.boxes[0].id, viewer.id];
    const canvas = viewer.renderer.domElement;
    const mounted = target.id === board.id && viewer.element.isConnected && canvas.isConnected;
    owned.dispose();
    owned.dispose();
    const removed = !canvas.isConnected && !target.id && !target.childElementCount &&
      board.removed && viewer.removed && owned.webgl.disposed && owned.boards.length === 0;

    const webgl = new WebGLManager();
    const shared = new Context({ webgl });
    const next = new Board({ embedded: true, boxes: [new Box({ component: new GLTFViewer.Component() })] });
    const id = shared.addBoard(next);
    next.make(target);
    const retained = webgl.existingRenderer.domElement;
    shared.dispose();
    const empty = retained.isConnected && webgl.boards.size === 0;
    const reopened = new Context({ idPrefix: "right", webgl });
    const model = new GLTFViewer.Component();
    reopened.addBoard({ embedded: true, boxes: [new Box({ component: model })] }).make(target);
    const reused = retained === model.renderer.domElement;
    reopened.dispose();
    webgl.dispose();
    webgl.dispose();
    return { lazy, ids, mounted, removed, id, empty, reused, disposed: !retained.isConnected };
  });
  assert.deepEqual(result, {
    lazy: true,
    ids: ["left-board-0", "left-board-0-box-0", "left-board-0-box-0-component"],
    mounted: true, removed: true, id: "board-0", empty: true, reused: true, disposed: true,
  });
});

test("the HTML report links its embedded boards through a resize and a reset", async t => {
  const page = await openPage(t, "/test/plot-tests/fixed-board-documents/index.html");
  await page.locator("#reset:enabled").waitFor();
  assert.equal(await page.locator(".board").count(), 3);
  assert.equal(await page.locator("body > canvas.dbslice-canvas").count(), 1);
  const checkCases = async count => {
    await page.waitForFunction(n =>
      document.querySelectorAll(".point").length === n &&
      document.querySelectorAll(".plot-series").length === n, count);
    assert.equal(await page.locator("#selection").textContent(), count + " of 29 cases");
  };
  await checkCases(29);
  await page.getByRole("button", { name: "Lower loss" }).click();
  await checkCases(16);
  await page.setViewportSize({ width: 530, height: 740 });
  await page.waitForFunction(() => document.querySelector(".comparison .board").clientHeight === 660);
  await checkCases(16);
  await page.getByRole("button", { name: "All cases" }).click();
  await checkCases(29);
});

test("an embedded board shares one reflow observer across nested WebGL plots", async t => {
  const page = await report(t);
  const result = await page.evaluate(async () => {
    const { Context, Box, GLTFViewer } = await import("/build/dbslice.js");
    const host = document.querySelector(".host");
    const parent = host.parentElement;
    const observers = [];
    const Resize = window.ResizeObserver;
    window.ResizeObserver = class extends Resize {
      constructor(callback) {
        super(callback);
        this.targets = new Set();
        observers.push(this.targets);
      }
      observe(node) { this.targets.add(node); super.observe(node); }
      unobserve(node) { this.targets.delete(node); super.unobserve(node); }
      disconnect() { this.targets.clear(); super.disconnect(); }
    };
    const watched = () => observers.map(targets => [targets.has(host), targets.has(parent)]);
    const context = new Context();
    const group = new Box();
    const board = context.addBoard({ embedded: true, boxes: [group] });
    board.make(host);
    const initial = watched();
    const lazy = context.webgl.existingRenderer === null;
    const viewers = [0, 1].map(() => new Box({ component: new GLTFViewer.Component() }));
    group.updateBoxes({ boxesToAdd: viewers });
    const both = watched();
    group.updateBoxes({ boxesToRemove: [viewers[0].id] });
    const one = watched();
    group.updateBoxes({ boxesToRemove: [viewers[1].id] });
    const empty = watched();
    parent.style.width = "480px";
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const width = group.width;
    group.updateBoxes({ boxesToAdd: [new Box({ component: new GLTFViewer.Component() })] });
    const again = watched();
    context.dispose();
    window.ResizeObserver = Resize;
    return { initial, lazy, both, one, empty, width, again, removed: watched() };
  });
  assert.deepEqual(result, {
    initial: [[true, false]], lazy: true, both: [[true, true]], one: [[true, true]],
    empty: [[true, false]], width: 480, again: [[true, true]], removed: [[false, false]],
  });
});

test("an embedded model follows reflow and keeps a chosen view on resize", async t => {
  const page = await report(t);
  const fixture = await page.evaluateHandle(async () => {
    const { Context, Box, GLTFViewer } = await import("/build/dbslice.js");
    const context = new Context();
    const viewer = new GLTFViewer.Component({
      data: { url: "/test/plot-tests/markdown/assets/run_190.glb" },
      layout: { cameraDirection: [-1, 0.5, 0.5], cameraUp: [0, 0, 1] },
    });
    const board = context.addBoard({ embedded: true, boxes: [new Box({ component: viewer })] });
    board.make(document.querySelector(".host"));
    await viewer.update();
    return { context, viewer };
  });
  const distance = () => fixture.evaluate(({ viewer }) => viewer.controls.getDistance());
  assert.equal(await fixture.evaluate(({ viewer }) => viewer.controls.enableDamping), false);
  const position = () => fixture.evaluate(({ viewer }) => viewer.camera.position.toArray());
  const width = async value => {
    await page.locator("main").evaluate((node, w) => { node.style.width = w + "px"; }, value);
    await page.waitForFunction(w => document.querySelector(".board-box").clientWidth === w, value);
  };
  const initial = await distance();
  await width(235);
  assert.ok(await distance() > initial);

  const area = await page.locator(".plot-area").boundingBox();
  await page.mouse.move(area.x + 30, area.y + 40);
  await page.mouse.down();
  await page.mouse.move(area.x + 110, area.y + 50, { steps: 4 });
  await page.mouse.up();
  const rotated = await position();
  await width(800);
  assert.deepEqual(await position(), rotated);
  await fixture.evaluate(({ viewer }) => viewer.resetView());
  assert.notDeepEqual(await position(), rotated);
  assert.ok(Math.abs(await distance() - initial) < 1e-6);

  // Increasing the preceding paragraph height moves the scissor rectangle,
  // even though the window, board size and scroll position have not changed.
  const scissorY = () => fixture.evaluate(({ viewer }) => {
    const gl = viewer.renderer.getContext();
    return gl.getParameter(gl.SCISSOR_BOX)[1];
  });
  const settle = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await settle();
  const before = await scissorY();
  await page.locator("main").evaluate(node => {
    const paragraph = document.createElement("div");
    paragraph.style.height = "80px";
    node.prepend(paragraph);
  });
  await settle();
  assert.equal(await scissorY(), before - 80);
  await fixture.evaluate(({ context }) => context.dispose());
});

test("a shared render pass honours all boards' scheduled callbacks once", async t => {
  const page = await report(t);
  const draws = await page.evaluate(async () => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const first = context.addBoard();
    const second = context.addBoard();
    const calls = [];
    // The first renderer request enables window-wide drawing.
    const canvas = context.webgl.renderer.domElement;
    for (const board of [first, second]) {
      board.sharedState.events.webgl.render.subscribe(() => calls.push(board.id));
      board.sharedState.services.scheduler.markDirty();
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    context.dispose();
    return { calls, released: !canvas.isConnected };
  });
  assert.deepEqual(draws, { calls: ["board-0", "board-1"], released: true });
});

test("profiles mounted after brushing retain typed IDs, colour order and the full source", async t => {
  const page = await report(t);
  const fixture = await page.evaluateHandle(async () => {
    const { Context, Dataset } = await import("/build/dbslice.js");
    const context = new Context();
    const rows = [{ itemId: 7, x: 1 }, { itemId: "7", x: 2 }];
    const dataset = new Dataset({ data: rows, continuousProperties: ["x"] });
    dataset.applyOptions();
    context.addDataset(dataset, "study");
    const filter = context.getOrCreateFilter("cases", "study");
    const other = context.getOrCreateFilter("other", "study");
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [2, 2], brushing: true };

    const series = rows.map(({ itemId, x }) => ({
      itemId, cKey: x, data: [{ x: 0, y: x }, { x: 1, y: x + 1 }],
    }));
    const colourMap = ["#ff0000", "#0000ff"];
    const board = context.addBoardFromJson({
      options: { embedded: true, layout: { columns: 2 } },
      boxes: [
        { component: {
          type: "LineSeries", data: { series, filterId: filter.id }, layout: { colourMap },
        } },
        { component: {
          type: "LineSeries", data: { series }, layout: { colourMap, filterId: filter.id },
        } },
      ],
    });
    board.make(document.querySelector(".host"));
    const [linked, hover] = board.boxes.map(box => box.component);
    await Promise.all([linked.update(), hover.update()]);
    return { context, filter, other, linked, hover, original: linked.data.series };
  });
  const lines = () => fixture.evaluate(({ linked, hover }) => {
    function visibleLines(plot) {
      const paths = plot.element.querySelectorAll(".plot-series .line");
      return Array.from(paths, node => [node.__data__.itemId, node.style.stroke]);
    }
    return { linked: visibleLines(linked), hover: visibleLines(hover) };
  });
  const numericIdLine = [7, "rgb(255, 0, 0)"];
  const stringIdLine = ["7", "rgb(0, 0, 255)"];
  const both = [numericIdLine, stringIdLine];
  assert.deepEqual(await lines(), { linked: [stringIdLine], hover: both });

  const brush = range => fixture.evaluate(async ({ filter }, range) => {
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range, brushing: true };
    await new Promise(requestAnimationFrame);
  }, range);
  await brush([1, 1]);
  assert.deepEqual(await lines(), { linked: [numericIdLine], hover: both });
  await brush([3, 4]);
  assert.deepEqual(await lines(), { linked: [], hover: both });
  await brush([]);
  assert.deepEqual(await lines(), { linked: both, hover: both });

  await fixture.evaluate(async ({ linked, other }) => {
    linked.data.filterId = other.id;
    await linked.update();
  });
  await brush([2, 2]);
  assert.deepEqual(await lines(), { linked: both, hover: both });
  const saved = await fixture.evaluate(({ context, linked, original, filter, other }) => {
    const same = linked.data.series === original;
    const { data } = linked.toJson();
    context.dispose();
    return {
      same, data, remaining: [filter, other].map(f => f.itemIdsInFilter.observers.length),
    };
  });
  assert.equal(saved.same, true);
  assert.equal(saved.data.filterId, "other");
  assert.deepEqual(saved.data.series.map(s => s.itemId), [7, "7"]);
  assert.deepEqual(saved.remaining, [0, 0]);
});
