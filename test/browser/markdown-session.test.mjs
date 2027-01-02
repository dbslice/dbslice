// Reopen the same linked note in the editor and both offline exports.
//
// The profiles precede their brush. The dataset and filter are declared last.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { prepareVault } from "../plot-tests/obsidian-fixed-boards/prepare.mjs";
import { openPage } from "./fixtures.mjs";

function fence(block) {
  return ["```dbslice", JSON.stringify(block), "```"].join("\n");
}

test("a Board can declare resources for earlier plots despite errors elsewhere", async t => {
  const page = await openPage(t, "/build/markdown-viewer.html");
  const items = [
    { itemId: "a", x: 1, y: 3 },
    { itemId: "b", x: 2, y: 4 },
  ];
  const scatter = {
    type: "Board",
    id: "scatter",
    plots: [{
      type: "MetaDataScatter",
      data: { filterId: "cases", xProperty: "x", yProperty: "y" },
    }],
  };
  const histogram = {
    type: "Board",
    id: "range",
    datasets: [{ id: "designs", items }],
    filters: [{ id: "cases", datasetId: "designs" }],
    plots: [{
      type: "MetaDataHistogram",
      data: { filterId: "cases", property: "x" },
      state: { range: [1.5, 2] },
    }],
  };
  const repeated = { type: "Context", datasets: [{ id: "duplicate", items }] };
  const missing = { type: "Context", datasets: [{ id: "file", url: "./assets/lost.json" }] };
  const text = [scatter, repeated, missing, repeated, histogram].map(fence).join("\n\n");
  await page.getByRole("button", { name: "Edit Markdown" }).click();
  await page.locator("#source").fill(text);
  await page.getByRole("button", { name: "Preview" }).click();
  const alerts = page.locator("#main [role=alert]");
  assert.equal(await alerts.filter({ hasText: /Duplicate dataset ID "duplicate"/ }).count(), 2);
  assert.equal(await alerts.filter({ hasText: "lost.json" }).count(), 1);
  const marks = page.locator('[data-board-id="scatter"] .point');
  assert.equal(await marks.first().getAttribute("item-id"), "b");
  assert.equal(await marks.count(), 1);
  await page.getByRole("button", { name: "All cases" }).click();
  await marks.nth(1).waitFor();
  assert.equal(await page.locator("#main .board").count(), 2);
  assert.equal(await page.locator("canvas").count(), 0);
  assert.equal(await page.locator("#source").inputValue(), text);
});

test("a Markdown board shares its filter with an HTML table in another block", async t => {
  const page = await openPage(t, "/build/markdown-viewer.html");
  const items = Array.from({ length: 20 }, (_, i) => ({ itemId: i, x: i }));
  const table = {
    type: "Board",
    id: "table",
    layout: { height: 180 },
    plots: [{ type: "MetaDataTable", data: { filterId: "cases" } }],
  };
  const histogram = {
    type: "Board",
    id: "range",
    datasets: [{ id: "designs", items }],
    filters: [{ id: "cases", datasetId: "designs" }],
    plots: [{
      type: "MetaDataHistogram",
      data: { filterId: "cases", property: "x" },
      state: { range: [4, 8] },
    }],
  };
  await page.getByRole("button", { name: "Edit Markdown" }).click();
  await page.locator("#source").fill([table, histogram].map(fence).join("\n\n"));
  await page.getByRole("button", { name: "Preview" }).click();
  const view = page.locator('[data-board-id="table"]');
  const ids = view.locator("tbody th");
  await ids.first().waitFor();
  assert.deepEqual(await ids.allTextContents(), ["4", "5", "6", "7", "8"]);
  await page.locator('[data-board-id="range"]').getByRole("button", { name: "All cases" }).click();
  await ids.nth(19).waitFor();
  const pinned = await view.locator(".plot-area").evaluate(area => {
    const heading = area.querySelector("thead th");
    const top = heading.getBoundingClientRect().top;
    area.scrollTop = 120;
    return area.scrollTop > 0 && Math.abs(heading.getBoundingClientRect().top - top) < 1;
  });
  assert.ok(pinned);
  assert.equal(await page.locator("canvas").count(), 0);
});

test("a short Markdown button grid scrolls and can restore its saved keys", async t => {
  const page = await openPage(t, "/build/markdown-viewer.html");
  const block = {
    type: "Board",
    id: "buttons",
    layout: { height: 90 },
    plots: [{
      type: "MetaDataButtons",
      data: { property: "tag", items: Array.from({ length: 12 }, (_, tag) => ({ itemId: tag, tag })) },
      layout: { numCols: 2 },
      state: { selectedKeys: [0] },
    }],
  };
  await page.getByRole("button", { name: "Edit Markdown" }).click();
  await page.locator("#source").fill(fence(block));
  await page.getByRole("button", { name: "Preview" }).click();
  const area = page.locator(".dbslice-metadata-buttons");
  assert.ok(await area.evaluate(node =>
    getComputedStyle(node).overflowY === "auto" && node.scrollHeight > node.clientHeight));
  const last = page.getByRole("button", { name: "11", exact: true });
  await last.click();
  await page.getByRole("button", { name: "11", pressed: true }).waitFor();
  await page.getByRole("button", { name: "Saved categories" }).click();
  await page.getByRole("button", { name: "11", pressed: false }).waitFor();
  assert.ok(await page.getByRole("button", { name: "0", pressed: true }).isVisible());
});

async function checkCases(page, expected) {
  for (const mark of [".plot-series", ".point"]) {
    const selector = ".dbslice-board " + mark;
    await page.waitForFunction(({ selector, count }) => {
      return document.querySelectorAll(selector).length === count;
    }, { selector, count: expected.length });
    const ids = await page.locator(selector).evaluateAll(nodes =>
      nodes.map(node => node.__data__.itemId).sort());
    assert.deepEqual(ids, expected);
  }
}

test("the editor and CLI embed a linked Obsidian note with a local table and GLB", async t => {
  const folder = mkdtempSync(join(tmpdir(), "dbslice-linked-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  await prepareVault(folder);
  const note = join(folder, "Linked.md");
  const table = join(folder, "assets", "stator.json");
  const model = join(folder, "assets", "run_190.glb");
  const { items } = JSON.parse(readFileSync(table, "utf8"));
  const all = items.map(row => row.itemId).sort();
  const selected = items.filter(row => row.Yp_hub >= 0.02 && row.Yp_hub <= 0.04);
  const saved = selected.map(row => row.itemId).sort();
  assert.equal(saved.length, 16);

  const page = await openPage(t, "/build/markdown-viewer.html");
  await page.locator("#file").setInputFiles(note);
  await page.locator("#choose").waitFor();
  await page.locator("#export").click();
  assert.match(await page.locator("#status").textContent(), /Choose \.\/assets\//);
  await page.locator("#attachment").setInputFiles([table, model]);
  await page.locator("#choose").waitFor({ state: "hidden" });
  await checkCases(page, saved);
  await page.getByRole("button", { name: "All cases", exact: true }).click();
  await checkCases(page, all);

  // Export while the live selection differs from the saved range.
  const browserOutput = join(folder, "browser.html");
  const cliOutput = join(folder, "cli.html");
  const downloading = page.waitForEvent("download");
  await page.locator("#export").click();
  const download = await downloading;
  await download.saveAs(browserOutput);
  execFileSync(process.execPath, ["scripts/export-figures.mjs", note, cliOutput]);
  rmSync(join(folder, "assets"), { recursive: true });

  await page.unrouteAll();
  await page.context().setOffline(true);
  const requests = [];
  page.on("request", request => {
    if (!request.isNavigationRequest()) {
      requests.push(request.url());
    }
  });
  for (const output of [browserOutput, cliOutput]) {
    await page.goto(pathToFileURL(output).href);
    await checkCases(page, saved);
    await page.getByRole("button", { name: "Reset view" }).waitFor();
    assert.equal(await page.locator(".dbslice-board").count(), 3);
    assert.equal(await page.locator("canvas").count(), 1);
    assert.equal(await page.locator("#main [role=alert], #main pre").count(), 0);
    await page.getByRole("button", { name: "All cases", exact: true }).click();
    await checkCases(page, all);
  }
  assert.deepEqual(requests, []);
});
