// Exercise a metadata table added by the chooser and one linked to a scatter plot.
// Cases 7 and "7" have the same displayed ID but must remain distinct.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "./fixtures.mjs";

async function openStudy(t, plots = []) {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.addStyleTag({ path: "src/style/dbslice.css" });
  const context = await page.evaluateHandle(async plots => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const items = [
      { itemId: 7, loss: 1, lean: 4, model: "Baseline" },
      { itemId: "7", loss: 7, lean: 1, model: "<b>Trial</b>" },
      { itemId: 11, loss: 4, lean: 2, model: "Reference" },
    ];
    const board = await context.addBoardFromSpec({
      id: "study",
      datasets: [{ id: "runs", items }],
      filters: [{ id: "cases", datasetId: "runs" }],
      plots,
    });
    board.make(document.querySelector("main"));
    return context;
  }, plots);
  const select = range => context.evaluate((context, range) => {
    const filter = context.getFilter("cases");
    filter.prepareState([{ property: "loss", range }], { replace: true })();
  }, range);
  const ids = page.locator('tbody tr:visible th[scope="row"]');
  return { page, context, select, ids };
}

test("a table added to a filtered board reopens from its filter reference", async t => {
  const { page, context, select, ids } = await openStudy(t);
  await select([0, 5]);
  await page.getByRole("button", { name: "Add plot" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("select[name=plot]").selectOption("MetaDataTable");
  await dialog.getByRole("button", { name: "Add plot" }).click();
  await ids.nth(1).waitFor();
  assert.deepEqual(await ids.allTextContents(), ["7", "11"]);
  assert.ok(await page.getByRole("cell", { name: "Baseline" }).isVisible());

  const saved = await context.evaluate(async context => {
    const spec = context.toSpec();
    context.dispose();
    const next = new context.constructor();
    const [board] = await next.addSessionFromSpec(spec);
    board.make(document.querySelector("main"));
    return spec.boards[0].plots[0];
  });
  assert.equal(saved.type, "MetaDataTable");
  assert.deepEqual(saved.data, { filterId: "cases" });
  await ids.nth(1).waitFor();
  assert.deepEqual(await ids.allTextContents(), ["7", "11"]);
  await page.getByRole("button", { name: "Remove plot" }).click();
  assert.equal(await page.locator("table").count(), 0);
});

test("table and scatter share typed highlights and recover from an empty selection", async t => {
  const { page, context, select, ids } = await openStudy(t, [
    { type: "MetaDataTable", data: { filterId: "cases" } },
    { type: "MetaDataScatter", data: { filterId: "cases", xProperty: "loss", yProperty: "lean" } },
  ]);
  const highlighted = page.locator("tbody tr.highlighted");
  const activeIds = () => context.evaluate(ctx => {
    return ctx.getFilter("cases").highlightItemIds.state.itemIds;
  });
  await page.getByRole("cell", { name: "<b>Trial</b>" }).hover();
  assert.deepEqual(await activeIds(), ["7"]);
  await page.getByRole("cell", { name: "Baseline" }).hover();
  assert.deepEqual(await activeIds(), [7]);
  await page.locator('.point[item-id="11"]').hover();
  assert.deepEqual(await highlighted.locator("th").allTextContents(), ["11"]);
  await page.locator("thead").hover();
  assert.deepEqual(await activeIds(), []);
  assert.equal(await highlighted.count(), 0);

  // Keep the string ID while the numeric one exits and re-enters the D3 join.
  const trial = await page.locator("tbody tr").nth(1).elementHandle();
  await select([6, 8]);
  await page.locator("tbody tr").nth(1).waitFor({ state: "detached" });
  assert.equal(await trial.evaluate(row => row === document.querySelector("tbody tr")), true);
  assert.equal(await trial.evaluate(row => row.__data__.itemId), "7");
  await select([]);
  await ids.nth(2).waitFor();
  assert.equal(await trial.evaluate(row => row === document.querySelectorAll("tbody tr")[1]), true);

  await page.getByRole("cell", { name: "Baseline" }).hover();
  assert.deepEqual(await activeIds(), [7]);
  await select([8, 9]);
  await ids.first().waitFor({ state: "hidden" });
  assert.deepEqual(await activeIds(), []);
  assert.equal(await ids.count(), 0);
  assert.equal(await page.locator("tbody tr").count(), 0);
  assert.ok(await page.getByText("No cases match the current filters.").isVisible());
  await select([]);
  await ids.nth(2).waitFor();
  assert.deepEqual(await ids.allTextContents(), ["7", "7", "11"]);
});

test("the standalone table updates values, column headings and hover on retained rows", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  const table = await page.evaluateHandle(async () => {
    const { MetaDataTable } = await import("/build/dbslice.js");
    const element = document.querySelector("main");
    const hover = [];
    const renderer = new MetaDataTable.Renderer({ element, onHighlight: ids => hover.push(ids) });
    renderer.update({ items: [{ itemId: 1, x: 1234567 }, { itemId: "1", y: 3 }] });
    return { renderer, hover };
  });
  const rows = page.locator("tbody tr");
  const headings = page.locator("thead th");
  assert.deepEqual(await headings.allTextContents(), ["itemId", "x", "y"]);
  assert.deepEqual(await rows.first().locator("td").allTextContents(), ["1234567", ""]);
  await rows.first().hover();
  assert.deepEqual(await table.evaluate(value => value.hover), [[1]]);
  await headings.first().hover();
  await table.evaluate(({ renderer }) => {
    renderer.update({
      items: [{ itemId: "1", value: 4 }, { itemId: 1, value: 5.012 }],
      layout: { valueFormat: ".1f" },
    });
    renderer.highlightItems([1]);
  });
  assert.deepEqual(await headings.allTextContents(), ["itemId", "value"]);
  assert.deepEqual(await rows.locator("td").allTextContents(), ["4.0", "5.0"]);
  assert.equal(await page.locator("tr.highlighted td").getAttribute("title"), "5.012");
  await table.evaluate(({ renderer }) => renderer.destroy());
  assert.equal(await page.locator("main > *").count(), 0);
});

test("linked highlights reveal the first requested case and preserve table order", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent('<!doctype html><main style="height:100px;overflow:auto"></main>');
  const table = await page.evaluateHandle(async () => {
    const { MetaDataTable } = await import("/build/dbslice.js");
    const element = document.querySelector("main");
    const renderer = new MetaDataTable.Renderer({ element });
    const items = Array.from({ length: 30 }, (_, itemId) => ({ itemId }));
    renderer.update({ items });
    return renderer;
  });
  const area = page.locator("main");
  const selected = page.locator("tbody tr.highlighted th");
  const scrollTop = () => area.evaluate(element => element.scrollTop);
  const highlight = ids => table.evaluate((renderer, ids) => renderer.highlightItems(ids), ids);
  await page.mouse.move(20, 200);
  await highlight([29, 0]);
  assert.deepEqual(await selected.allTextContents(), ["0", "29"]);
  const bottom = await scrollTop();
  assert.ok(bottom > 0);
  await area.hover();
  await highlight([0]);
  assert.deepEqual(await selected.allTextContents(), ["0"]);
  assert.equal(await scrollTop(), bottom);
  await page.mouse.move(20, 200);
  await highlight([0]);
  assert.equal(await scrollTop(), 0);
  await highlight([]);
  assert.equal(await selected.count(), 0);
});
