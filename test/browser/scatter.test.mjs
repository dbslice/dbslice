// Check standalone point identity and the scatter view on a linked board.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard } from "./fixtures.mjs";

test("standalone scatter preserves coincident typed IDs, colours and its host SVG", async (t) => {
  const page = await openBoard(t);
  const result = await page.evaluate(async () => {
    const { ScatterRenderer } = await import("/build/renderers.js");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const element = document.createElementNS(svg.namespaceURI, "g");
    element.setAttribute("transform", "translate(60,5)");
    svg.append(element);
    document.body.append(svg);
    const actions = [];
    const scatter = new ScatterRenderer({
      element,
      onHighlight: (ids) => actions.push(ids),
    });
    const items = [
      { itemId: 7, x: 2, y: 3, category: "first" },
      { itemId: "7", x: 2, y: 3, category: "second", label: "<b>seven</b>" },
    ];
    const inputs = {
      width: 200,
      height: 120,
      xProperty: "x",
      yProperty: "y",
      cProperty: "category",
      layout: { colourMap: ["red", "blue"], legend: false },
    };
    scatter.update({ ...inputs, items });
    const [first, second] = element.querySelectorAll(".point");
    const positions = [first, second].map((node) => [node.cx.baseVal.value, node.cy.baseVal.value]);
    const labels = [first, second].map((node) => node.querySelector("title").textContent);
    first.dispatchEvent(new MouseEvent("mouseover"));
    first.dispatchEvent(new MouseEvent("mouseout"));
    second.dispatchEvent(new MouseEvent("mouseover"));
    second.dispatchEvent(new MouseEvent("mouseout"));
    scatter.highlightItems([7]);
    const strokes = [first.style.strokeWidth, second.style.strokeWidth];
    scatter.highlightItems([]);
    scatter.update({ ...inputs, items: [items[1]] });
    const retained = second === element.querySelector(".point");
    const colour = second.style.fill;
    scatter.destroy();
    second.dispatchEvent(new MouseEvent("mouseover"));
    const empty = element.isConnected && !element.children.length;
    return { positions, labels, actions, strokes, retained, colour, empty };
  });

  assert.deepEqual(result, {
    positions: [[100, 60], [100, 60]],
    labels: ["7: x=2, y=3", "<b>seven</b>: x=2, y=3"],
    actions: [[7], [], ["7"], []],
    strokes: ["2px", "0px"],
    retained: true,
    colour: "blue",
    empty: true,
  });
});

test("explicit axis limits reset zoom only when their values change", async (t) => {
  const page = await openBoard(t);
  const positions = await page.evaluate(async () => {
    const { ScatterRenderer } = await import("/build/renderers.js");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.prepend(svg);
    const scatter = new ScatterRenderer({ element: svg });
    const layout = { xRange: [0, 4], yRange: [0, 2], groupBy: [] };
    const inputs = {
      items: [{ itemId: 1, x: 1, y: 1 }],
      width: 200,
      height: 100,
      xProperty: "x",
      yProperty: "y",
      layout,
    };
    const x = () => svg.querySelector(".point").cx.baseVal.value;
    scatter.update(inputs);
    const initial = x();
    const target = svg.querySelector(".zoom-area");
    const bounds = target.getBoundingClientRect();
    target.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true,
      deltaY: -500,
      clientX: bounds.x + 100,
      clientY: bounds.y + 50,
    }));
    const zoomed = x();
    layout.xRange = [0, 4];
    scatter.update(inputs);
    const retained = x();
    layout.xRange[1] = 2;
    scatter.update(inputs);
    const reset = x();
    scatter.destroy();
    svg.remove();
    return { initial, zoomed, retained, reset };
  });
  assert.equal(positions.initial, 50);
  assert.notEqual(positions.zoomed, positions.initial);
  assert.equal(positions.retained, positions.zoomed);
  assert.equal(positions.reset, 100);
});

test("board and standalone scatter agree on loss against lean for the stator cases", async (t) => {
  const page = await openBoard(t);
  const comparison = await page.evaluate(async () => {
    const { Dataset } = await import("/build/dbslice.js");
    const { ScatterRenderer } = await import("/build/renderers.js");
    const fixture = await fetch("/test/fixtures/hub-loss-29.json").then((r) => r.json());
    const lean = await fetch("/test/fixtures/stator-lean.json").then((r) => r.json());
    const items = fixture.items.map((row) => ({ ...row, compound_lean: lean[row.itemId] }));
    const dataset = new Dataset({ data: items });
    dataset.applyOptions();
    const context = window.testContext;
    context.addDataset(dataset);
    const filter = dataset.createFilter();
    context.addFilter(filter);
    const axes = { xProperty: "compound_lean", yProperty: "Yp_hub" };
    const plot = window.testBoard.boxes[2].component;
    plot.data = { ...axes, filterId: filter.id };
    plot.layout.noAxesAutoScale = true;
    await plot.update();

    const element = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.append(element);
    const scatter = new ScatterRenderer({ element });
    const positions = (root) => Array.from(root.querySelectorAll(".point"), (point) => [
      point.getAttribute("item-id"), point.cx.baseVal.value, point.cy.baseVal.value,
    ]).sort();
    function compare(rows) {
      scatter.update({
        ...axes,
        items: rows,
        width: plot.plotAreaWidth,
        height: plot.plotAreaHeight,
        fullExtents: dataset.continuousExtents,
        layout: { noAxesAutoScale: true },
      });
      return { board: positions(plot.plotAreaSel.node()), standalone: positions(element) };
    }

    const all = compare(items);
    filter.requestSetContinuousFilterRange.state = {
      dimId: filter.continuousProperties.indexOf("Yp_hub"),
      range: [0.020, 0.040],
      brushing: false,
    };
    await new Promise(requestAnimationFrame);
    const lower = compare(items.filter((row) => row.Yp_hub >= 0.020 && row.Yp_hub <= 0.040));
    scatter.destroy();
    return { all, lower };
  });

  assert.equal(comparison.all.board.length, 29);
  assert.equal(comparison.lower.board.length, 16);
  assert.deepEqual(comparison.all.board, comparison.all.standalone);
  assert.deepEqual(comparison.lower.board, comparison.lower.standalone);
  assert.deepEqual(comparison.lower.board, comparison.all.board.slice(0, 16));
});

test("zoom holds the visible scatter window across filtering and resets on new axes", async (t) => {
  const page = await openBoard(t);
  const result = await page.evaluate(async () => {
    const box = window.testBoard.boxes[2];
    const plot = box.component;
    plot.layout.groupBy = ["Simulation type"];
    await plot.update();
    const area = plot.plotAreaSel.node();
    const point = () => area.querySelector('.point[item-id="item_02"]');
    // The legend can wrap as the box changes size. Compare fractions of the
    // actual data window, which excludes the rows allocated to the legend.
    function position() {
      const clip = area.querySelector(".clip-rect");
      return [
        point().cx.baseVal.value / clip.width.baseVal.value,
        point().cy.baseVal.value / clip.height.baseVal.value,
      ];
    }
    const initial = position();
    point().dispatchEvent(new MouseEvent("mouseover"));
    const hover = plot.filter.highlightItemIds.state.itemIds;
    point().dispatchEvent(new MouseEvent("mouseout"));
    const cleared = plot.filter.highlightItemIds.state.itemIds;

    const target = area.querySelector(".zoom-area");
    const bounds = target.getBoundingClientRect();
    target.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true,
      deltaY: -500,
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2,
    }));
    const zoomed = position();
    async function select(range) {
      plot.filter.requestSetContinuousFilterRange.state = { dimId: 0, range, brushing: false };
      await new Promise(requestAnimationFrame);
    }
    await select([0.94, 1.1]);
    const filtered = position();
    const line = area.querySelector(".joining-line");
    const start = line.getPointAtLength(0);
    const distance = Math.hypot(start.x - point().cx.baseVal.value, start.y - point().cy.baseVal.value);
    box.width += 100;
    box.height += 30;
    box.update();
    await plot.update();
    const resized = position();
    await select([0, 0.1]);
    const empty = !area.querySelector(".point");
    await select([]);
    const restored = position();

    plot.data = { ...plot.data, xProperty: "Peak f", yProperty: "Average f" };
    await plot.update();
    const labels = [".x-axis-text", ".y-axis-text"].map((name) => area.querySelector(name).textContent);
    const reset = position();
    return { initial, hover, cleared, zoomed, filtered, distance, resized, empty, restored, labels, reset };
  });

  assert.deepEqual(result.hover, ["item_02"]);
  assert.deepEqual(result.cleared, []);
  assert.notDeepEqual(result.zoomed, result.initial);
  assert.deepEqual(result.filtered, result.zoomed);
  assert.ok(result.distance < 0.001);
  assert.ok(result.empty);
  assert.deepEqual(result.labels, ["Peak f →", "↑ Average f"]);
  // SVG geometry uses single-precision coordinates, so compare fractions after resize.
  for (const axis of [0, 1]) {
    assert.ok(Math.abs(result.resized[axis] - result.zoomed[axis]) < 1e-6);
    assert.ok(Math.abs(result.restored[axis] - result.zoomed[axis]) < 1e-6);
    assert.ok(Math.abs(result.reset[axis] - (1 - result.initial[1 - axis])) < 1e-6);
  }
});
