// Exercise the checked-in boards in Chrome using local assets and a fresh page per test.
//
// openBoard serves fixtures without a listening server and reports startup and runtime errors.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

const origin = "http://dbslice.test";
const mixed = "/test/plot-tests/smoke-mixed/index.html";
let browser;

before(async () => {
  const executablePath = process.env.CHROME_PATH;
  const options = { args: ["--enable-unsafe-swiftshader"] };
  if (executablePath) {
    options.executablePath = executablePath;
  } else if (!existsSync(chromium.executablePath())) {
    options.channel = "chrome";
  }
  browser = await chromium.launch(options);
});

after(async () => {
  await browser?.close();
});

async function openBoard(t, path = mixed) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const errors = [];
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });

  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.stack));
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || !/^\/(test|build|src\/style)\//.test(url.pathname)) {
      return route.abort();
    }
    const file = "." + url.pathname;
    if (!existsSync(file)) {
      return route.fulfill({ status: 404 });
    }
    return route.fulfill({ path: file });
  });

  await page.goto(origin + path);
  await page.waitForFunction(() => window.testBoard);
  return page;
}

async function waitForModels(page, count) {
  await page.waitForFunction((expected) => {
    const viewers = window.testBoard.getAllBoxes.filter(
      (box) => box.component?.componentType === "GLTFViewer"
    );
    return viewers.length === expected && viewers.every((box) => box.component.modelRoot);
  }, count);
}

test("the reference and metadata pages mount their plots", async (t) => {
  const reference = await openBoard(t, "/test/index.html");
  await waitForModels(reference, 4);
  assert.equal(await reference.locator(".plot-series").count(), 4);

  const metadata = await openBoard(t, "/test/plot-tests/meta-data/index.html");
  assert.ok(await metadata.locator(".point").count() > 0);
  assert.equal(await metadata.locator(".keyLabel").count(), 1);
});

test("mixed board loads four models, points and series with hover and axis zoom", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  await page.locator(".plot-series").nth(3).waitFor();
  assert.equal(await page.locator(".point").count(), 4);
  assert.equal(await page.locator(".plot-series").count(), 4);

  for (const selector of [".point", "path.line"]) {
    const mark = page.locator(selector).first();
    await mark.dispatchEvent("mouseover");
    const tip = page.locator(".board-box-component")
      .filter({ has: mark })
      .locator(".tool-tip");
    assert.equal(await tip.evaluate((node) => node.style.opacity), "1");
    assert.ok(await tip.textContent());
    await mark.dispatchEvent("mouseout");
    assert.equal(await tip.evaluate((node) => node.style.opacity), "0");
  }

  const chart = page.locator("svg.plot-area").filter({ has: page.locator("path.line") });
  const domains = () => chart.evaluate((svg) => {
    const series = window.testBoard.getAllBoxes.find((box) => box.component.plotAreaId === svg.id);
    return { x: series.component.xScale.domain(), y: series.component.yScale.domain() };
  });
  for (const [axis, other] of [["x", "y"], ["y", "x"]]) {
    const initial = await domains();
    await chart.locator(".axis-" + axis).dispatchEvent("wheel", { deltaY: -100 });
    const changed = await domains();
    assert.notDeepEqual(changed[axis], initial[axis]);
    assert.deepEqual(changed[other], initial[other]);
  }
});

test("a dimension slider publishes its value and a filter plot accepts spaces in names", async (t) => {
  const page = await openBoard(t);
  const slider = page.locator("input.dim-slider");
  await slider.press("ArrowRight");
  assert.equal(await page.locator(".dim-slider-value").textContent(), "0.6");
  const state = await page.evaluate(() => {
    const { dimensions } = window.testBoard.sharedStateByAncestorId.context.state;
    return dimensions.find((dimension) => dimension.name === "Cut position").state;
  });
  assert.deepEqual(state, { value: 0.6, brushing: false });

  await page.locator(".board").click({ position: { x: 50, y: 805 } });
  await page.getByRole("button", { name: "Filters" }).click();
  await page.locator(".plot-title .plot-icon").click();
  await page.getByRole("button", { name: "Rank correlation" }).click();
  await page.locator(".dropdown-container select").selectOption("Peak f");
  await page.locator('input[value="Average f"]').check();
  await page.getByRole("button", { name: "Make plot" }).click();
  assert.equal(await page.locator(".keyLabel").textContent(), "Average f");
});

test("filtering reuses surviving models and removes their render subscriptions", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const group = await page.evaluateHandle(() => {
    return window.testBoard.boxes.find((box) => box.component.ctrl);
  });

  async function checkChildren(expected) {
    await waitForModels(page, expected.length);
    const state = await group.evaluate((box) => {
      const models = box.boxes.map((child) => [child.component.itemId, child.id]);
      const observers = box.component.boardEvents.webgl.render.observers;
      return {
        models: Object.fromEntries(models),
        ids: box.component.boxState.boxes.map((child) => child.itemId).sort(),
        elements: document.getElementById(box.id).querySelectorAll(".board-box").length,
        renderIds: observers.filter((o) => o.data).map((o) => o.data.boxId).sort()
      };
    });
    assert.deepEqual(state.ids, expected);
    assert.equal(state.elements, expected.length);
    assert.deepEqual(state.renderIds, Object.values(state.models).sort());
    return state.models;
  }

  const all = ["item_00", "item_01", "item_02", "item_03"];
  const original = await checkChildren(all);
  const bar = page.locator("svg.plot-area").filter({ hasText: "Baseline" }).locator("rect").first();
  await bar.click();
  const retained = await checkChildren(["item_00", "item_02"]);
  assert.equal(retained.item_00, original.item_00);
  assert.equal(retained.item_02, original.item_02);

  await bar.click();
  await checkChildren(all);
  await page.evaluate(() => {
    const [filter] = window.testBoard.sharedStateByAncestorId.context.state.filters;
    filter.requestSetContinuousFilterRange.state = { dimId: 0, range: [10, 11], brushing: false };
  });
  await checkChildren([]);
  await group.evaluate((box) => box.component.removePlot());
  assert.equal(await page.locator(".plot-title", { hasText: "GLTF viewers" }).count(), 0);
});

test("a second board pans nested boxes once and tears down a complete subtree", async (t) => {
  const page = await openBoard(t);
  const result = await page.evaluate(() => {
    const host = document.createElement("div");
    host.id = "other";
    document.body.append(host);
    const board = window.testContext.addBoardFromJson({
      position: { targetId: host.id, width: 400, height: 300 },
      boxes: [{
        position: { x: 10, y: 10, width: 300, height: 250 },
        component: { type: "PlotGroup" },
        boxes: [{
          position: { x: 15, y: 10, width: 200, height: 100 },
          component: {
            type: "DimensionSliders",
            data: { sliders: [{ dimensionName: "Cut position" }] }
          },
          boxes: []
        }]
      }]
    });
    board.make();
    const [root, child] = board.getAllBoxes;
    const [dimension] = window.testContext.sharedState.state.dimensions;
    const before = dimension.observers.length;
    const left = () => document.getElementById(child.id).getBoundingClientRect().left;
    const start = left();
    board.zoomed({ transform: { x: 50, y: 0, k: 1 } });
    const movement = left() - start;
    root.component.removePlot();
    return {
      boardId: child.boardId,
      movement,
      remaining: document.getElementById(board.id).querySelectorAll(".board-box").length,
      released: before - dimension.observers.length
    };
  });
  assert.deepEqual(result, { boardId: "board-1", movement: 50, remaining: 0, released: 1 });
});
