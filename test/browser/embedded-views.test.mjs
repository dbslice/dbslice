// Compare the independent figures in the Markdown note with their study data
// and the linked board. Each figure must keep its own selection and zoom.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openBoard, openPage } from "./fixtures.mjs";

const viewer = "/build/markdown-viewer.html";

async function zoomAndReset(figure, selector, attribute) {
  const mark = figure.locator(selector).first();
  const initial = await mark.getAttribute(attribute);
  await figure.locator(".zoom-area").evaluate(area => {
    const { x, y, width, height } = area.getBoundingClientRect();
    area.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true,
      shiftKey: true,
      deltaY: -500,
      clientX: x + width / 2,
      clientY: y + height / 2,
    }));
  });
  assert.notEqual(await mark.getAttribute(attribute), initial);
  await figure.getByRole("button", { name: "Reset zoom" }).click();
  assert.equal(await mark.getAttribute(attribute), initial);
}

test("scatter colours match the legend and profiles retain their own span coordinates", async t => {
  const page = await openPage(t, viewer);
  const scatter = page.locator('[data-figure-id="loss-by-lean"]');
  const profiles = page.locator('[data-figure-id="exit-loss"]');
  await scatter.locator(".legend-entry").first().waitFor();
  const key = await scatter.locator(".legend-entry").evaluateAll(entries => entries.map(entry => [
    entry.querySelector("text").textContent,
    entry.querySelector("rect").getAttribute("fill"),
  ]));
  assert.deepEqual(key, [["16.723", "#236b9f"], ["0.021", "#bf5727"]]);
  const colours = await scatter.locator(".point").evaluateAll(points => points.map(point => {
    const label = point.__data__.compound_lean.toFixed(3);
    const entry = [...point.closest("svg").querySelectorAll(".legend-entry")]
      .find(node => node.querySelector("text").textContent === label);
    return getComputedStyle(point).fill === getComputedStyle(entry.querySelector("rect")).fill;
  }));
  assert.equal(colours.length, 29);
  assert.ok(colours.every(Boolean));

  const fixture = JSON.parse(readFileSync("test/fixtures/stator-exit.json", "utf8"));
  const ids = ["run_190", "run_205", "run_531", "run_547"];
  const samples = await profiles.locator(".plot-series .line").evaluateAll(paths =>
    paths.map(path => [path.__data__.itemId, path.__data__.data]));
  assert.deepEqual(samples, ids.map(id => [id, fixture[id].data]));
  await zoomAndReset(scatter, ".point", "cx");
  await zoomAndReset(profiles, ".plot-series .line", "d");
});

async function ranks(page) {
  await page.locator(".keyLabel").first().waitFor();
  return page.locator(".keyLabel").evaluateAll(labels =>
    labels.map(({ __data__: bar }) => [bar.key, bar.value]));
}

test("version 1 rank bars preserve row order within equal output values", async t => {
  const page = await openPage(t, viewer);
  const figure = {
    version: 1,
    id: "ties",
    type: "MetaDataRankCorrBarChart",
    data: {
      inputProperties: ["a", "b"],
      outputProperty: "loss",
      items: [
        { itemId: "B", a: 1, b: 10, loss: 0.02 },
        { itemId: "A", a: 0, b: 10, loss: 0.05 },
        { itemId: "C", a: 1, b: 12, loss: 0.02 },
      ],
    },
  };
  await page.getByRole("button", { name: "Edit Markdown" }).click();
  await page.locator("#source").fill(["```dbslice", JSON.stringify(figure), "```"].join("\n"));
  await page.getByRole("button", { name: "Preview" }).click();
  // Stable descending output gives A, B, C. Reversing B and C would give b = −1.
  const plot = page.locator('[data-figure-id="ties"]');
  assert.deepEqual(await ranks(plot), [["a", -0.5], ["b", -0.5]]);
});

test("category choices leave the histogram, scatter and full-study ranks alone", async t => {
  const page = await openPage(t, viewer);
  const board = await openBoard(t, "/test/plot-tests/standalone/board.html");
  const expected = await ranks(board);
  assert.equal(expected.length, 4);
  assert.deepEqual(await ranks(page), expected);

  const histogram = page.locator('[data-figure-id="hub-loss-29"]');
  const categories = page.locator('[data-figure-id="separation"]');
  const clean = categories.locator(".bar-row").filter({ hasText: "clean" });
  const count = categories.locator("output");
  assert.equal(await categories.locator(".figure-ids").textContent(), '"run_205"');
  await clean.click();
  await clean.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await clean.getAttribute("aria-pressed"), "true");
  assert.equal(await count.textContent(), "16 of 29 cases");
  await categories.getByText("hub and casing", { exact: true }).click();
  assert.equal(await count.textContent(), "15 of 29 cases");
  assert.equal(await histogram.locator("output").textContent(), "16 of 29 cases");
  assert.equal(await page.locator(".scatter .point").count(), 29);
  assert.deepEqual(await ranks(page), expected);

  await histogram.getByRole("button", { name: "All cases" }).click();
  assert.equal(await count.textContent(), "15 of 29 cases");
  await clean.press("Enter");
  assert.equal(await count.textContent(), "29 of 29 cases");
  await categories.getByRole("button", { name: "Saved categories" }).click();
  assert.equal(await count.textContent(), "1 of 29 cases");
  assert.equal(await histogram.locator("output").textContent(), "29 of 29 cases");
});
