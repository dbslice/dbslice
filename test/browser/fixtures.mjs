// Exercise the checked-in pages in Chrome using local assets and a fresh page per test.
//
// openPage serves fixtures without a listening server. openBoard also waits for board startup.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before } from "node:test";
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

export async function openPage(t, path, deviceScaleFactor = 1) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor });
  const errors = [];
  t.after(async () => {
    const failures = await page.locator(".plot-fetch-error").allTextContents();
    await page.close();
    assert.deepEqual(failures, []);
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
  return page;
}

export async function openBoard(t, path = mixed, deviceScaleFactor = 1) {
  const page = await openPage(t, path, deviceScaleFactor);
  await page.waitForFunction(() => window.testBoard);
  return page;
}

export async function waitForModels(page, count) {
  await page.waitForFunction((expected) => {
    const viewers = window.testBoard.getAllBoxes.filter(
      (box) => box.component?.componentType === "GLTFViewer"
    );
    return viewers.length === expected && viewers.every((box) => box.component.modelRoot);
  }, count);
}
