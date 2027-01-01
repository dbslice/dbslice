// Check the pixels in exported PNGs against the source SVGs.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, openPage } from "./fixtures.mjs";

test("all five exported views retain their marks, titles, bar labels and colour keys", async (t) => {
  const page = await openPage(t, "/test/plot-tests/standalone/index.html");
  await page.locator("#profiles path.line").nth(28).waitFor();
  const results = await page.evaluate(async () => {
    const { svgToPng } = await import("/build/renderers.js");
    const results = [];
    for (const svg of document.querySelectorAll("figure svg")) {
      const image = await createImageBitmap(await svgToPng(svg));
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      image.close();

      const bounds = svg.getBoundingClientRect();
      function pixels(node) {
        const box = node.getBoundingClientRect();
        const x = (box.left - bounds.left) * 2;
        const y = (box.top - bounds.top) * 2;
        return ctx.getImageData(x, y, box.width * 2, box.height * 2).data;
      }
      const labels = svg.querySelectorAll(
        ".x-axis-label, .y-axis-label, .bar-key, .bar-value, .legend tspan"
      );
      const missing = [...labels].filter((node) =>
        !pixels(node).some((v, i) => i % 4 === 1 && v < 110)
      );
      // Sample only the data area so the key cannot stand in for the lines or points.
      const marks = svg.querySelector(".zoom-area, .gbars, .bar-row rect");
      const ink = pixels(marks);
      const blue = ink.some((v, i) => i % 4 === 2 && v - ink[i - 2] > 40);
      results.push({
        id: svg.id,
        size: canvas.width === svg.clientWidth * 2 && canvas.height === svg.clientHeight * 2,
        blue,
        missing: missing.map((node) => node.textContent),
      });
    }
    return results;
  });
  const views = ["histogram", "scatter", "separation", "correlation", "profiles"];
  assert.deepEqual(results, views.map((id) => ({ id, size: true, blue: true, missing: [] })));
});

test("scatter legend wraps on resize and matches the points in the PNG", async (t) => {
  const page = await openPage(t, "/test/plot-tests/standalone/index.html");
  await page.locator("#scatter .point").first().waitFor();
  const categories = [
    "Baseline stator blades",
    "Revised vane geometry",
    "Maximum compound lean with revised endwall contour",
  ];
  const colours = ["#246296", "#c54c30", "#14795b"];
  const result = await page.evaluate(async ({ categories, colours }) => {
    const { ScatterRenderer, svgToPng } = await import("/build/renderers.js");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const element = document.createElementNS(svg.namespaceURI, "g");
    const margin = { left: 55, top: 28, right: 20, bottom: 42 };
    const height = 340;
    svg.setAttribute("height", height + margin.top + margin.bottom);
    element.setAttribute("transform", "translate(55,28)");
    svg.append(element);
    document.body.prepend(svg);

    const scatter = new ScatterRenderer({ element });
    const items = categories.map((category, i) => ({ itemId: i, x: i, y: 2 - i, category }));
    function draw(width, rows) {
      svg.setAttribute("width", width + margin.left + margin.right);
      scatter.update({
        width, height, items: rows, xProperty: "x", yProperty: "y", cProperty: "category",
        colourDomain: categories,
        layout: { margin, legend: true, colourMap: colours, fillOpacity: 1 },
      });
    }
    const nodes = (selector) => Array.from(element.querySelectorAll(selector));
    const rowCount = () => new Set(nodes(".legend-entry rect")
      .map((node) => Math.round(node.getBoundingClientRect().top))).size;
    const lastColour = () => getComputedStyle(element.querySelector('[item-id="2"]')).fill;
    draw(900, items);
    const wideRows = rowCount();
    const before = lastColour();
    draw(250, items.slice(1));
    const filtered = lastColour();
    draw(250, items);

    const entries = nodes(".legend-entry");
    const labels = nodes(".legend-entry text");
    const titles = nodes(".legend-title");
    const bounds = svg.getBoundingClientRect();
    const inside = [...entries, ...titles].every((node) => {
      const box = node.getBoundingClientRect();
      return box.left >= bounds.left + margin.left - 1 && box.right <= bounds.right - margin.right + 1
        && box.top >= bounds.top && box.bottom <= bounds.bottom - margin.bottom + 1;
    });

    const scale = 2;
    const png = await svgToPng(svg, { scale });
    const bitmap = await createImageBitmap(png);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();

    // Convert each mark's screen position to pixels in the decoded PNG.
    function pixels(node, centre = false) {
      const box = node.getBoundingClientRect();
      const x = (box.left - bounds.left) * scale;
      const y = (box.top - bounds.top) * scale;
      const w = box.width * scale;
      const h = box.height * scale;
      if (centre) {
        return ctx.getImageData(x + w / 2, y + h / 2, 1, 1).data;
      }
      return ctx.getImageData(x, y, w, h).data;
    }
    function colour(node) {
      const [r, g, b] = pixels(node, true);
      return "#" + [r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("");
    }

    // Dark text on white should have at least one pixel below mid-grey in the RGBA red channel.
    const darkInkThreshold = 128;
    const missingText = [];
    for (const node of nodes(".legend-title tspan, .legend-entry tspan")) {
      const data = pixels(node);
      const hasInk = data.some((value, i) => i % 4 === 0 && value < darkInkThreshold);
      if (!hasInk) {
        missingText.push(node.textContent);
      }
    }

    const state = {
      wideRows, narrowRows: rowCount(), before, filtered, inside, missingText,
      wrappedLines: labels.at(-1).querySelectorAll("tspan").length,
      titles: titles.map((node) => node.textContent),
      labels: labels.map((node) => node.textContent),
      type: png.type,
      size: [canvas.width, canvas.height],
      swatches: nodes(".legend-entry rect").map(colour),
      points: nodes(".point").map(colour),
    };
    scatter.destroy();
    svg.remove();
    return state;
  }, { categories, colours });

  assert.ok(result.narrowRows > result.wideRows);
  assert.ok(result.wrappedLines > 1);
  assert.equal(result.filtered, result.before);
  assert.ok(result.inside);
  assert.deepEqual(result.titles, ["category"]);
  assert.deepEqual(result.labels, categories);
  assert.equal(result.type, "image/png");
  assert.deepEqual(result.size, [650, 820]);
  assert.deepEqual(result.missingText, []);
  assert.deepEqual(result.swatches, colours);
  assert.deepEqual(result.points, colours);
});

test("a board PNG includes the legend and both axis titles outside the data window", async (t) => {
  const page = await openBoard(t, "/test/plot-tests/standalone/board.html");
  const result = await page.evaluate(async () => {
    const { svgToPng } = await import("/build/dbslice.js");
    const plot = window.testBoard.boxes[1].component;
    const svg = plot.plotAreaSel.node();
    const margin = plot.layout.margin;
    const before = svg.outerHTML;
    const png = await svgToPng(svg, { margin, scale: 1 });
    const image = await createImageBitmap(png);
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    image.close();

    // The board positions the SVG in the box with CSS. The PNG must apply
    // the margins exactly once, including on the right-aligned X title.
    const bounds = svg.getBoundingClientRect();
    function hasInk(selector) {
      const box = svg.querySelector(selector).getBoundingClientRect();
      const x = box.left - bounds.left + margin.left;
      const y = box.top - bounds.top + margin.top;
      const pixels = ctx.getImageData(x, y, box.width, box.height).data;
      return pixels.some((value, i) => i % 4 === 0 && value < 128);
    }
    return {
      intact: before === svg.outerHTML,
      width: canvas.width,
      height: canvas.height,
      expectedWidth: svg.clientWidth + margin.left + margin.right,
      expectedHeight: svg.clientHeight + margin.top + margin.bottom,
      visible: [".legend-title", ".x-axis-label", ".y-axis-label"].map(hasInk),
    };
  });
  assert.ok(result.intact);
  assert.equal(result.width, result.expectedWidth);
  assert.equal(result.height, result.expectedHeight);
  assert.deepEqual(result.visible, [true, true, true]);
});
