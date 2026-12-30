// Exercise SVG profiles through the standalone bundle, including updates that
// switch between individual cases and statistics without replacing the host.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, openPage } from "./fixtures.mjs";

async function openLines(t) {
  const page = await openPage(t, "/test/plot-tests/standalone/index.html");
  const host = await page.evaluateHandle(async () => {
    const { LineSeriesRenderer } = await import("/build/renderers.js");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", 600);
    svg.setAttribute("height", 320);
    const element = document.createElementNS(svg.namespaceURI, "g");
    element.setAttribute("transform", "translate(60,30)");
    const title = document.createElementNS(svg.namespaceURI, "title");
    svg.append(element);
    element.append(title);
    const tooltip = document.createElement("div");
    document.body.prepend(svg, tooltip);

    const highlights = [];
    const changes = [];
    const renderer = new LineSeriesRenderer({
      element,
      tooltip,
      onHighlight: (ids) => highlights.push(ids),
      onCut: ({ dimensionName, value, brushing }) => {
        changes.push({ dimensionName, value, brushing });
      },
    });
    const draw = (series, layout, options) => {
      renderer.update({ series, layout, width: 500, height: 240, ...options });
    };
    const nodes = (selector) => Array.from(element.querySelectorAll(selector));
    return { element, title, renderer, draw, nodes, tooltip, highlights, changes };
  });
  return { page, host };
}

test("profile colours follow the supplied domain and highlights preserve typed IDs", async (t) => {
  const { host } = await openLines(t);
  const result = await host.evaluate((view) => {
    const { draw, renderer, nodes, element, title, tooltip, highlights } = view;
    const profiles = [
      { itemId: 7, label: "Numeric", cKey: "B", data: [{ x: 0, y: 1 }, { x: 1, y: 2 }] },
      { itemId: "7", label: "<b>Seven</b>", cKey: "A", data: [{ x: 0, y: 2 }, { x: 1, y: 1 }] },
    ];
    const layout = { legend: true, colourMap: ["red", "blue"], cSet: "Model" };
    const show = (series) => draw(series, layout, { colourDomain: ["A", "B"] });
    const colours = () => nodes(".line").map((node) => getComputedStyle(node).stroke);
    show(profiles);
    const legend = nodes(".legend-entry text").map((node) => node.textContent);
    const initial = colours();
    const [numeric, text] = nodes(".line");
    text.dispatchEvent(new MouseEvent("mouseover"));
    const label = tooltip.textContent;
    text.dispatchEvent(new MouseEvent("mouseout"));
    renderer.highlightItems([7]);
    const marked = [numeric, text].map((node) => getComputedStyle(node).stroke);
    renderer.highlightItems([]);
    show([profiles[0]]);
    const filtered = colours();
    show([]);
    const empty = nodes(".line, .cut-line, .legend-entry").length;
    show(profiles);
    const restored = colours();
    const path = nodes(".line")[0];
    renderer.destroy();
    path.dispatchEvent(new MouseEvent("mouseover"));
    const intact = element.isConnected
      && element.children.length === 1 && element.firstChild === title;
    return { legend, initial, label, marked, filtered, empty, restored, highlights, intact };
  });

  const red = "rgb(255, 0, 0)";
  const blue = "rgb(0, 0, 255)";
  assert.deepEqual(result.legend, ["A", "B"]);
  assert.deepEqual(result.initial, [blue, red]);
  assert.equal(result.label, "<b>Seven</b>");
  assert.deepEqual(result.marked, [blue, "rgb(211, 211, 211)"]);
  assert.deepEqual(result.highlights, [["7"], []]);
  assert.deepEqual(result.filtered, [blue]);
  assert.equal(result.empty, 0);
  assert.deepEqual(result.restored, result.initial);
  assert.ok(result.intact);
});

test("profile colours retain filtered categories until the colour property changes", async (t) => {
  const { host } = await openLines(t);
  const legends = await host.evaluate(({ draw, nodes }) => {
    function labels(keys, property) {
      const data = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
      draw(keys.map((cKey) => ({ cKey, data })), { cProperty: property });
      return nodes(".legend-entry text").map((node) => node.textContent);
    }
    return [
      labels(["A", "B"], "Model"),
      labels(["B"], "Model"),
      labels([128000], "Pressure"),
    ];
  });
  assert.deepEqual(legends, [["A", "B"], ["A", "B"], ["128000"]]);
});

test("switching to group means replaces profiles with sample deviation bands", async (t) => {
  const { host } = await openLines(t);
  const result = await host.evaluate(({ draw, nodes }) => {
    const profiles = [2, 4, 6, 9].map((y, itemId) => ({
      itemId,
      cKey: itemId < 3 ? "group" : "single",
      data: [{ x: 0, y }, { x: 1, y: y + 1 }],
    }));
    const counts = () => [".line", ".mean-line", ".area"].map((selector) => nodes(selector).length);
    draw(profiles, {});
    const before = counts();
    draw(profiles, { yAxisMean: true });
    const means = counts();
    const bands = nodes(".area").map((area) => area.__data__);
    draw(profiles.slice(0, 2), {});
    return { before, means, bands, after: counts() };
  });
  assert.deepEqual(result.before, [4, 0, 0]);
  assert.deepEqual(result.means, [0, 2, 2]);
  assert.deepEqual(result.bands, [
    { c: "group", data: [{ x: 0, y: 4, y0: 2, y1: 6 }, { x: 1, y: 5, y0: 3, y1: 7 }] },
    { c: "single", data: [{ x: 0, y: 9, y0: 9, y1: 9 }, { x: 1, y: 10, y0: 10, y1: 10 }] },
  ]);
  assert.deepEqual(result.after, [2, 0, 0]);
});

test("a cut drag reports axis values and applying a new position stays silent", async (t) => {
  const { page, host } = await openLines(t);
  const start = await host.evaluate(({ draw, nodes }) => {
    const profiles = [{ itemId: 0, data: [{ x: 0, y: 0 }, { x: 10, y: 1 }] }];
    const layout = { xRange: [0, 10], yRange: [0, 1] };
    const cuts = [{ dimensionName: "Section", type: "x", value: 2 }];
    draw(profiles, layout, { cuts });
    const rect = nodes(".cut-line")[0].getBoundingClientRect();
    return { x: rect.left, y: rect.top + rect.height / 2, profiles, layout };
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // The supplied 500 px inner width spans ten units. Travel three units.
  await page.mouse.move(start.x + 150, start.y, { steps: 4 });
  await page.mouse.up();

  const result = await host.evaluate(({ draw, nodes, changes }, { profiles, layout }) => {
    const count = changes.length;
    const cuts = [{ dimensionName: "Section", type: "x", value: 4 }];
    draw(profiles, layout, { cuts });
    const x = nodes(".cut-line")[0].getBoundingClientRect().left;
    return { changes, count, x };
  }, start);
  assert.ok(result.changes.some((change) => change.brushing));
  assert.deepEqual(result.changes.at(-1), { dimensionName: "Section", value: 5, brushing: false });
  assert.equal(result.changes.length, result.count);
  assert.equal(result.x - start.x, 100);
});

test("an interrupted cut restores the original position and ignores late mouse events", async (t) => {
  const { page, host } = await openLines(t);
  for (const action of ["empty", "rebind", "destroy"]) {
    const start = await host.evaluate(({ draw, nodes, changes }) => {
      changes.length = 0;
      const profiles = [{ data: [{ x: 0, y: 0 }, { x: 10, y: 1 }] }];
      const cuts = [{ dimensionName: "Section", type: "x", value: 2 }];
      draw(profiles, { xRange: [0, 10], yRange: [0, 1] }, { cuts });
      const rect = nodes(".cut-line")[0].getBoundingClientRect();
      return { x: rect.left, y: rect.top + rect.height / 2 };
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 50, start.y);
    await host.evaluate(({ draw, renderer }, action) => {
      if (action === "empty") {
        draw([], {});
      } else if (action === "rebind") {
        renderer.setCuts([{ dimensionName: "Section", type: "y", value: 0.5 }]);
      } else {
        renderer.destroy();
      }
    }, action);
    await page.mouse.move(start.x + 100, start.y);
    await page.mouse.up();
    assert.deepEqual(await host.evaluate(({ changes }) => changes), [
      { dimensionName: "Section", value: 3, brushing: true },
      { dimensionName: "Section", value: 2, brushing: false },
    ], action);
    if (action === "rebind") {
      assert.equal(await host.evaluate(({ nodes }) => nodes(".cut-line")[0].__data__.value), 0.5);
    }
  }
});

test("switching a time profile to mesh segments keeps the segments separate", async (t) => {
  const { host } = await openLines(t);
  const state = await host.evaluate(({ draw, nodes }) => {
    const data = [1, 2].map((day) => ({ x: new Date(2026, 0, day), y: day }));
    draw([{ itemId: 1, data }], { xscale: "time" });
    const ticks = nodes(".axis-x .tick");
    const dates = ticks.length > 0 && ticks.every((tick) => tick.__data__ instanceof Date);

    const segments = [[[0, 2], [1, 2]], [[3, 0], [4, 0]]];
    draw([{ itemId: 1, data: segments }], {
      segmentedLine: true,
      xRange: [0, 4],
      yRange: [0, 2],
    });
    const path = nodes(".line")[0];
    const subpaths = path.getAttribute("d").match(/M/g).length;
    return { dates, subpaths, length: path.getTotalLength() };
  });
  // Each horizontal segment spans a quarter of the width.
  assert.deepEqual(state, { dates: true, subpaths: 2, length: 250 });
});

test("the standalone renderer and the linked board draw the same profiles", async (t) => {
  const page = await openBoard(t);
  await page.locator(".plot-series").nth(3).waitFor();
  const result = await page.evaluate(async () => {
    const { LineSeriesRenderer } = await import("/build/renderers.js");
    const plots = window.testBoard.boxes.map((box) => box.component);
    const plot = plots.find((entry) => entry.componentType === "LineSeries");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.append(svg);
    const renderer = new LineSeriesRenderer({ element: svg });
    renderer.update({
      series: plot.data.series,
      layout: plot.layout,
      colourDomain: plot.highlightFilter.categoricalUniqueValues[plot.layout.cSet],
      width: plot.plotAreaWidth,
      height: plot.plotAreaHeight,
    });
    const read = (root) => Array.from(root.querySelectorAll(".line"), (path) => [
      path.__data__.itemId, path.getAttribute("d"), getComputedStyle(path).stroke,
    ]);
    const board = read(plot.plotAreaSel.node());
    const standalone = read(svg);
    renderer.destroy();
    svg.remove();
    return { board, standalone };
  });
  assert.equal(result.board.length, 4);
  assert.deepEqual(result.standalone, result.board);
});
