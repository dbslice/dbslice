// Compare the independent SVG page with an actual linked board on the same rows.
//
// Read the rows attached to each bin so matching totals cannot mask a case mix-up.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openBoard, openPage } from "./fixtures.mjs";

const example = "/test/plot-tests/standalone/";

async function standalone(t) {
  const page = await openPage(t, example + "index.html");
  await page.locator("#ids button").first().waitFor();
  return page;
}

function bins(page) {
  return page.locator(".gbars .bar").evaluateAll((bars) => bars.map((bar) => {
    const bin = bar.__data__;
    return [bin.x0, bin.x1, bin.map((row) => row.itemId).sort()];
  }));
}

function summaries(page) {
  return page.evaluate(() => {
    const bars = (selector) => Array.from(document.querySelectorAll(selector), (node) => {
      const { key, value } = node.__data__;
      return [key, +value.toFixed(10)];
    });
    const profiles = [...document.querySelectorAll(".plot-series")].map((node) => {
      const { itemId, data } = node.__data__;
      return [itemId, data.length];
    });
    return { counts: bars(".key-label"), ranks: bars(".keyLabel"), profiles: profiles.sort() };
  });
}

test("a standalone page and a linked board show the same bins, ranges and cases", async (t) => {
  const page = await standalone(t);
  const loaded = await page.evaluate(() => performance.getEntriesByType("resource")
    .filter((resource) => resource.name.endsWith(".js"))
    .map((resource) => new URL(resource.name).pathname));
  assert.deepEqual(loaded.sort(), [
    "/build/renderers.js",
    example + "standalone.js",
    example + "stator.js",
  ]);
  assert.equal(await page.locator("canvas").count(), 0);

  const board = await openBoard(t, example + "board.html");
  for (const [preset, range, count] of [
    [null, [], 29],
    ["lower", [0.020, 0.040], 16],
    ["wide", [0.020, 0.055], 29],
    ["gap", [0.041, 0.047], 0],
    ["clear", [], 29],
  ]) {
    if (preset) {
      await page.locator(`[data-preset="${preset}"]`).click();
      await board.evaluate(async (range) => {
        const plot = window.testBoard.boxes[0].component;
        plot.filter.requestSetContinuousFilterRange.state = {
          dimId: plot.dimId,
          range,
          brushing: false,
        };
        await new Promise(requestAnimationFrame);
      }, range);
    }

    const selected = await bins(page);
    assert.equal(selected.length, 20);
    assert.deepEqual(selected, await bins(board));
    const ids = selected.flatMap((bin) => bin[2]).sort();
    assert.equal(ids.length, count);
    assert.deepEqual(await page.locator("#ids button:visible").allTextContents(), ids);
    const summary = await summaries(page);
    assert.deepEqual(summary, await summaries(board));
    assert.deepEqual(summary.profiles, ids.map((id) => [id, 55]));
    assert.equal(summary.ranks.length, count ? 4 : 0);
    assert.equal(summary.counts.reduce((sum, [, n]) => sum + n, 0), count);
    for (const host of [page, board]) {
      const key = await host.locator(".scatter .legend-entry").evaluateAll((entries) =>
        entries.map((entry) => [
          entry.querySelector("text").textContent,
          entry.querySelector("rect").getAttribute("fill"),
        ]));
      assert.deepEqual(key, [["16.723", "#236b9f"], ["0.021", "#bf5727"]]);
      const points = await host.locator(".point").evaluateAll((nodes) =>
        nodes.map((point) => point.__data__.itemId).sort());
      assert.deepEqual(points, ids);
      const clipped = await host.locator(".point").evaluateAll((nodes) => nodes.some((point) => {
        const rect = point.closest(".scatter").querySelector(".clip-rect");
        const r = point.r.baseVal.value;
        const x = point.cx.baseVal.value;
        const y = point.cy.baseVal.value;
        return x < r || x > rect.width.baseVal.value - r || y < r || y > rect.height.baseVal.value - r;
      }));
      assert.equal(clipped, false);
      const brush = host.locator(".gbrush .selection");
      assert.equal(await brush.isVisible(), range.length > 0);
      if (range.length) {
        const [start, end] = await brush.evaluate((node) => {
          const width = node.parentNode.querySelector(".overlay").width.baseVal.value;
          const left = node.x.baseVal.value;
          return [left / width, (left + node.width.baseVal.value) / width];
        });
        const min = selected[0][0];
        const span = selected.at(-1)[1] - min;
        assert.ok(Math.abs(min + start * span - range[0]) < 1e-8);
        assert.ok(Math.abs(min + end * span - range[1]) < 1e-8);
      }
    }
  }
});

test("an embedded figure beside a board restores the same bins and typed IDs", async t => {
  const page = await openBoard(t, example + "board.html");
  const board = page.locator(".board").first();
  const figure = page.locator(".dbslice-figure");
  const markdown = readFileSync("test/plot-tests/markdown/stator.md", "utf8");
  const json = markdown.match(/^```dbslice\r?\n([\s\S]*?)^```/m)[1];

  for (const [range, count] of [
    [[], 29],
    [[0.020, 0.040], 16],
    [[0.020, 0.055], 29],
    [[0.041, 0.047], 0],
    [[], 29],
    [[0.03307509, 0.040], 7],
  ]) {
    const view = await page.evaluateHandle(async ({ json, range }) => {
      const { mountFigure, readFigure } = await import("/build/figures.js");
      const definition = readFigure(json);
      definition.state = { range };
      const plot = window.testBoard.boxes[0].component;
      plot.filter.requestSetContinuousFilterRange.state = {
        dimId: plot.dimId, range, brushing: false,
      };
      await new Promise(requestAnimationFrame);
      const view = mountFigure(document.querySelector("main"), definition);
      await view.ready;
      return view;
    }, { json, range });

    const expected = await bins(board);
    assert.equal(expected.length, 20);
    assert.deepEqual(await bins(figure), expected);
    assert.equal(await figure.locator("output").textContent(), count + " of 29 cases");
    assert.equal(await figure.locator(".gbrush .selection").isVisible(), !!range.length);
    if (count === 7) {
      assert.match(await figure.locator(".figure-ids").textContent(), /run_194/);
    }

    await figure.getByText("All cases", { exact: true }).click();
    assert.equal(await figure.locator("output").textContent(), "29 of 29 cases");
    await view.evaluate(mount => mount.reset());
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.deepEqual(await bins(figure), expected);
    await view.evaluate(mount => {
      mount.destroy();
      mount.destroy();
    });
    await view.dispose();
    assert.equal(await figure.count(), 0);
    assert.deepEqual(await bins(board), expected);
  }
});

test("category clicks filter cases and profiles while retaining the other category counts", async (t) => {
  const page = await standalone(t);
  const board = await openBoard(t, example + "board.html");
  const counts = [["clean", 15], ["hub", 13], ["hub and casing", 1]];
  for (const host of [page, board]) {
    const toggle = host.getByText("hub and casing", { exact: true });
    await toggle.click();
    await host.waitForFunction(() => document.querySelectorAll(".point").length === 1);
    assert.deepEqual(await summaries(host), {
      counts, profiles: [["run_205", 55]], ranks: [],
    });
    await toggle.click();
    await host.waitForFunction(() => document.querySelectorAll(".point").length === 29);
    assert.equal((await summaries(host)).ranks.length, 4);
    await host.locator('[series-name="run_194"] .line').dispatchEvent("mouseover");
    assert.equal(await host.locator('.gbars .bar[style*="stroke-width: 4px"]').count(), 1);
    assert.equal(await host.locator('.bar-row rect[style*="stroke-width: 4px"]').count(), 1);
    assert.equal(await host.locator('.point[item-id="run_194"]').evaluate((p) => p.style.stroke), "red");
    await host.locator('[series-name="run_194"] .line').dispatchEvent("mouseout");
  }
});

test("standalone brush, linked highlights and resize keep the original data", async (t) => {
  const page = await standalone(t);
  const bounds = await page.locator(".gbrush .overlay").boundingBox();
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(bounds.x + bounds.width * 0.01, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.60, y, { steps: 8 });
  await page.mouse.up();

  const before = await bins(page);
  const readout = await page.locator("#selection").textContent();
  assert.match(readout, /^16 of 29/);
  const point = page.locator('[item-id="run_205"]');
  await point.hover();
  assert.match(await page.locator("#detail").textContent(), /^run_205/);
  const highlighted = page.locator('.gbars .bar[style*="stroke-width: 4px"]');
  assert.equal(await highlighted.count(), 1);
  await page.mouse.move(0, 0);
  assert.equal(await highlighted.count(), 0);

  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForFunction(() => document.querySelector(".gbrush .overlay").width.baseVal.value < 300);
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 360);
  assert.deepEqual(await bins(page), before);
  assert.equal(await page.locator("#selection").textContent(), readout);
  await page.getByRole("button", { name: "Clear brush" }).click();
  assert.equal(await page.locator(".point").count(), 29);
});

test("scatter and line legends share the title row when wide and stay flush right", async (t) => {
  const page = await standalone(t);
  for (const width of [1320, 350, 1320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    for (const id of ["scatter", "profiles"]) {
      const result = await page.locator("#" + id).evaluate((svg) => {
        const bounds = (selector) => svg.querySelector(selector).getBoundingClientRect();
        const key = bounds(".legend");
        const title = bounds(".y-axis-label");
        const plot = bounds(".zoom-area");
        return {
          right: plot.right - key.right,
          shared: Math.abs(key.bottom - title.bottom) < 2,
          separate: key.bottom <= title.top || key.left > title.right,
        };
      });
      assert.ok(Math.abs(result.right) < 1);
      assert.ok(result.separate);
      assert.equal(result.shared, width === 1320);
    }
  }
});

test("a static SVG skips the brush, retains typed IDs and releases only its own marks", async (t) => {
  const page = await standalone(t);
  const state = await page.evaluate(async () => {
    const { HistogramRenderer } = await import("/build/renderers.js");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const label = document.createElementNS(svg.namespaceURI, "title");
    svg.append(label);
    const renderer = new HistogramRenderer({ element: svg });
    const items = [{ itemId: 7, x: 0 }, { itemId: "7", x: 1 }, { itemId: 8, x: null }];
    const inputs = { items, property: "x", width: 200, height: 100, fullExtent: [0, 1] };
    renderer.update(inputs);
    renderer.highlightItems(["7"]);
    renderer.update({ ...inputs, width: 300 });
    const bins = [...svg.querySelectorAll(".bar")];
    const counts = bins.map((bar) => bar.__data__.length);
    const marked = bins.filter((bar) => bar.style.strokeWidth === "4px");
    const ids = marked.flatMap((bar) => bar.__data__.map((row) => row.itemId));
    const brush = Boolean(svg.querySelector(".gbrush"));
    renderer.destroy();
    const intact = svg.children.length === 1 && svg.firstChild === label;
    return { ids, total: counts.reduce((a, b) => a + b, 0), brush, intact };
  });
  assert.deepEqual(state, { ids: ["7"], total: 2, brush: false, intact: true });
});

test("SVG defaults, labels and tick overrides are independent of the data", async (t) => {
  const page = await standalone(t);
  const result = await page.evaluate(async () => {
    const { HistogramRenderer, ScatterRenderer } = await import("/build/renderers.js");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.append(svg);
    const items = [{ itemId: 1, x: 2, y: 5 }, { itemId: 2, x: 4, y: 7 }];
    const input = { width: 500, height: 240, items };
    const histogram = new HistogramRenderer({ element: svg });
    const data = { ...input, property: "x", fullExtent: [2, 4] };
    const text = (selector) => [...svg.querySelectorAll(selector)].map((node) => node.textContent);
    const fill = (selector) => {
      const mark = svg.querySelector(selector);
      return [getComputedStyle(mark).fill, mark.getAttribute("fill-opacity")];
    };
    const edges = () => [...svg.querySelectorAll(".bar")].map((bar) => bar.__data__.x0);
    histogram.update(data);
    const bars = fill(".bar");
    const before = edges();
    const ticks = text(".y-axis .tick text");
    const grid = svg.querySelectorAll(".grid-line").length;
    histogram.update({
      ...data,
      layout: {
        colour: "purple", fillOpacity: 0.4, grid: false, xTickNumber: 2, xTickFormat: ".2f",
      },
    });
    const custom = fill(".bar");
    const after = edges();
    const formatted = text(".x-axis .tick text");
    const noGrid = !svg.querySelector(".grid-line");
    histogram.destroy();

    const scatter = new ScatterRenderer({ element: svg });
    scatter.update({
      ...input,
      xProperty: "x",
      yProperty: "y",
      layout: { xRange: [5, 0], yRange: [8, 4], xLabel: "Length (m)" },
    });
    const points = fill(".point");
    const labels = text(".x-axis-label, .y-axis-label");
    const legend = Boolean(svg.querySelector(".legend-entry"));
    scatter.destroy();
    svg.remove();
    return { bars, ticks, grid, custom, before, after, formatted, noGrid, points, labels, legend };
  });
  assert.deepEqual(result.bars, ["rgb(70, 130, 180)", "0.7"]);
  assert.deepEqual(result.ticks, ["0", "1"]);
  assert.ok(result.grid > 0 && result.noGrid);
  assert.deepEqual(result.custom, ["rgb(128, 0, 128)", "0.4"]);
  assert.deepEqual(result.formatted, ["2.00", "3.00", "4.00"]);
  assert.deepEqual(result.after, result.before);
  assert.deepEqual(result.points, ["rgb(70, 130, 180)", "0.5"]);
  assert.deepEqual(result.labels, ["← Length (m)", "↓ y"]);
  assert.equal(result.legend, false);
});
