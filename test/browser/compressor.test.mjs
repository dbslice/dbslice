// Exercise the compressor page without requiring the public release in Git.
//
// Give each pressure one distinct case. The count alone cannot tell whether
// an asynchronous profile was replaced when the pressure changed.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "./fixtures.mjs";

test("the compressor page reads only the profiles and GLBs selected by pressure", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  const config = {
    dataset: { context: { primaryInputs: ["compound_lean", "pexit"], primaryOutputs: ["Yp_hub"] } },
    metaData: { path: "items.json" },
    extracts: [
      {
        extractId: "stator_exit_line_Yp", type: "line", path: "${itemId}.json",
        xLabel: "Yp", yLabel: "Span fraction",
      },
      {
        extractId: "stator_3d_surface", type: "glb", path: "${itemId}.glb",
        render: { cameraDirection: { x: -1, y: 0.5, z: 0.5 } },
      },
    ],
  };
  const items = [
    { itemId: "a", pexit: 128000, compound_lean: 8, Yp_hub: 0.04, Separation: "hub" },
    { itemId: "b", pexit: 144000, compound_lean: 12, Yp_hub: 0.03, Separation: "clean" },
  ];
  const reads = [];
  await page.route("**/integrations/dbsliceAI.js", route => route.fulfill({ path: "integrations/dbsliceAI.js" }));
  await page.route("**/img/dbslice-logo.svg", route => route.fulfill({ path: "img/dbslice-logo.svg" }));
  await page.route("**/compressor/sample/**", route => {
    const path = route.request().url().split("/sample/")[1];
    reads.push(path);
    if (path === "config/config.json") {
      return route.fulfill({ json: config });
    }
    if (path === "items.json") {
      return route.fulfill({ json: { items } });
    }
    if (path.endsWith(".glb")) {
      return route.fulfill({ path: "test/items/item_00/model.glb" });
    }
    const x = path === "a.json" ? 0.1 : 0.2;
    return route.fulfill({ json: { data: [{ x, y: 0 }, { x, y: 1 }] } });
  });
  const url = new URL("/test/plot-tests/compressor/index.html?sample", page.url());
  await page.goto(url.href);

  async function check(id, x) {
    await page.waitForFunction(id => document.querySelector(".plot-series")?.__data__.itemId === id, id);
    const series = await page.locator(".plot-series").evaluate(node => node.__data__);
    assert.equal(series.data[0].x, x);
    assert.equal(await page.locator(".point").getAttribute("item-id"), id);
    assert.equal(await page.locator("tbody th").textContent(), id);
    assert.equal(await page.locator(".board-box .board-box .plot-title").textContent(), id);
  }
  await check("a", 0.1);
  assert.deepEqual(reads.slice().sort(), ["a.glb", "a.json", "config/config.json", "items.json"]);
  await page.getByRole("button", { name: "144" }).click();
  await check("b", 0.2);
  assert.deepEqual(reads.slice(4).sort(), ["b.glb", "b.json"]);
  assert.equal(await page.locator("canvas").count(), 1);
});
