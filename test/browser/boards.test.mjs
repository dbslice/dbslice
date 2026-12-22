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
