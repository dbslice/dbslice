// Compare the standalone horizontal bars with the two board data sources.
//
// Category counts ignore their own filter. Correlations use every constraint
// and depend on the order of tied observations.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, openPage } from "./fixtures.mjs";

test("standalone bars preserve typed keys, colours and the supplied SVG", async (t) => {
  const page = await openPage(t, "/test/plot-tests/standalone/index.html");
  const result = await page.evaluate(async () => {
    const { BarChartRenderer } = await import("/build/renderers.js");
    const element = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.append(element);
    const actions = [];
    const chart = new BarChartRenderer({ element, onSelect: (key) => actions.push(key) });
    const bars = [{ key: 7, value: 2 }, { key: "7", value: 1 }, { key: "empty", value: 0 }];
    const inputs = {
      bars,
      width: 300,
      height: 150,
      selectedKeys: ["7"],
      colourDomain: ["7", 7, "empty"],
      layout: { removeZeroBar: true, colourMap: ["navy", "gold", "grey"] },
    };
    chart.update(inputs);
    chart.highlightItems([7]);
    const marks = [...element.querySelectorAll(".bar")];
    const initial = marks.map((bar) => [
      bar.width.baseVal.value,
      bar.style.fill,
      bar.getAttribute("opacity"),
      bar.style.strokeWidth,
    ]);
    const ticks = [...element.querySelectorAll(".x-axis .tick text")].map((tick) => tick.textContent);
    const click = (node) => node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    click(marks[0]);
    click(marks[1]);

    chart.update({ ...inputs, width: 180, bars: [bars[1]], selectedKeys: [] });
    const survivor = element.querySelector(".bar");
    const resized = [
      survivor === marks[1],
      survivor.width.baseVal.value,
      survivor.style.fill,
      survivor.getAttribute("opacity"),
    ];
    click(marks[0]);
    chart.destroy();
    click(survivor);
    return { initial, ticks, actions, resized, empty: element.isConnected && !element.children.length };
  });
  assert.deepEqual(result, {
    initial: [[300, "gold", "0.2", "4px"], [150, "navy", "1", "0px"]],
    ticks: ["0", "1", "2"],
    actions: [7, "7"],
    resized: [true, 180, "navy", "1"],
    empty: true,
  });
});

test("board counts ignore their own selection, linked highlights respect it", async (t) => {
  const page = await openBoard(t);
  const result = await page.evaluate(async () => {
    const { Dataset } = await import("/build/dbslice.js");
    const dataset = new Dataset({
      data: [
        { itemId: 7, kind: "Baseline", x: 1 },
        { itemId: "7", kind: "Improved", x: 2 },
        { itemId: 8, kind: "Improved", x: 3 },
      ],
      categoricalProperties: ["kind"],
      continuousProperties: ["x"],
    });
    dataset.applyOptions();
    const context = window.testContext;
    context.addDataset(dataset);
    const filter = dataset.createFilter();
    context.addFilter(filter);
    const plot = window.testBoard.boxes[1].component;
    plot.data = { property: "kind", filterId: filter.id };
    await plot.update();
    const marks = () => plot.plotAreaSel.selectAll(".bar").nodes();
    const read = () => marks().map((bar) => [
      bar.__data__.key,
      bar.__data__.value,
      bar.getAttribute("opacity"),
      bar.style.strokeWidth,
    ]);
    filter.highlightItemIds.state = { itemIds: ["7"] };
    const before = read();

    const first = marks()[0];
    first.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await plot.update();
    const selected = read();
    const ids = filter.itemIdsInFilter.state.itemIds;
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [1, 2], brushing: false };
    await plot.update();
    const constrained = read();

    const row = first.closest(".bar-row");
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await plot.update();
    const cleared = read();
    plot.removePlot();
    first.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return { before, selected, ids, constrained, cleared, keys: filter.categoricalFilterSelected[0] };
  });
  assert.deepEqual(result, {
    before: [["Baseline", 1, "1", "0px"], ["Improved", 2, "1", "4px"]],
    selected: [["Baseline", 1, "1", "0px"], ["Improved", 2, "0.2", "0px"]],
    ids: [7],
    constrained: [["Baseline", 1, "1", "0px"], ["Improved", 1, "0.2", "0px"]],
    cleared: [["Baseline", 1, "1", "0px"], ["Improved", 1, "1", "4px"]],
    keys: [],
  });
});

test("rank bars keep signed geometry, input colours and the board's tie order", async (t) => {
  const page = await openBoard(t, "/test/plot-tests/standalone/board.html");
  const result = await page.evaluate(async () => {
    const { Dataset } = await import("/build/dbslice.js");
    const context = window.testContext;
    const data = [
      { itemId: 1, output: 1, inverse: 4, rising: 1, tied: 1, neutral: 2 },
      { itemId: 2, output: 2, inverse: 3, rising: 2, tied: 2, neutral: 4 },
      { itemId: 3, output: 3, inverse: 2, rising: 3, tied: 4, neutral: 1 },
      { itemId: 4, output: 4, inverse: 1, rising: 4, tied: 4, neutral: 3 },
    ];
    const dataset = new Dataset({ data });
    dataset.applyOptions();
    context.addDataset(dataset);
    const filter = dataset.createFilter();
    context.addFilter(filter);
    const element = document.createElement("div");
    element.id = "rank-board";
    document.body.append(element);
    const board = context.addBoardFromJson({
      position: { targetId: element.id, width: 500, height: 300 },
      boxes: [{
        position: { width: 480, height: 280 },
        component: {
          type: "MetaDataRankCorrBarChart",
          data: {
            filterId: filter.id,
            inputProperties: ["inverse", "rising", "tied", "neutral"],
            outputProperty: "output",
          },
          layout: { colourMap: ["navy", "gold", "teal", "grey"] },
        },
      }],
    });
    board.make();
    const plot = board.boxes[0].component;
    await plot.update();
    const area = plot.plotAreaSel;
    const fraction = (px) => +(px / plot.plotAreaWidth).toFixed(3);
    const zero = fraction(area.select(".zero-line").node().x1.baseVal.value);
    const rows = area.selectAll(".bar").nodes().map((bar) => [
      bar.__data__.key,
      fraction(bar.x.baseVal.value),
      fraction(bar.width.baseVal.value),
      bar.style.fill,
    ]);
    plot.layout.removeZeroBar = true;
    await plot.update();
    const nonzero = area.selectAll(".keyLabel").nodes().map((label) => label.textContent);
    filter.requestSetContinuousFilterRange.state = {
      dimId: filter.continuousProperties.indexOf("output"),
      range: [1, 1],
      brushing: false,
    };
    await plot.update();
    const empty = area.selectAll(".bar-chart").empty();
    context.removeBoard(board);
    return { zero, rows, nonzero, empty };
  });
  assert.deepEqual(result, {
    zero: 0.5,
    rows: [
      ["neutral", 0.5, 0, "grey"],
      ["tied", 0.5, 0.4, "teal"],
      ["inverse", 0, 0.5, "navy"],
      ["rising", 0.5, 0.5, "gold"],
    ],
    nonzero: ["tied", "inverse", "rising"],
    empty: true,
  });
});
