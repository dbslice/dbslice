// Exercise typed button selections on a private table and a shared case filter.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "./fixtures.mjs";

async function openStudy(t, spec) {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.addStyleTag({ path: "src/style/dbslice.css" });
  const context = await page.evaluateHandle(async spec => {
    const { Context } = await import("/build/dbslice.js");
    const context = new Context();
    const board = await context.addBoardFromSpec(spec, { embedded: true });
    board.make(document.querySelector("main"));
    return context;
  }, spec);
  const button = (name, pressed) => page.getByRole("button", { name, exact: true, pressed });
  return { page, context, button };
}

test("standalone buttons format labels, report raw keys and release their own listeners", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main><button>Host</button></main>");
  const result = await page.evaluate(async () => {
    const { MetaDataButtons } = await import("/build/dbslice.js");
    const element = document.querySelector("main");
    const clicked = [];
    const renderer = new MetaDataButtons.Renderer({ element, onSelect: key => clicked.push(key) });
    const layout = { valueScale: 0.001, valueFormat: ".1f", allLabel: "All" };
    const categories = [{ key: 128000, value: 9 }];
    renderer.update({ categories, layout });
    const [all, pressure] = element.querySelectorAll(".dbslice-category");
    pressure.click();
    renderer.update({ categories: [], layout });
    pressure.click();
    all.click();
    renderer.destroy();
    all.click();
    return { clicked, label: pressure.textContent, remaining: element.textContent };
  });
  assert.deepEqual(result, { clicked: [128000, null], label: "128.0", remaining: "Host" });
});

test("a private grid toggles multiple typed keys even when labels coincide", async t => {
  const items = [{ itemId: 1, tag: 7 }, { itemId: 2, tag: "7" }, { itemId: 3, tag: "A" }];
  const { page, context, button } = await openStudy(t, {
    id: "tags",
    plots: [{
      type: "MetaDataButtons",
      data: { items, property: "tag" },
      layout: { numCols: 2 },
      state: { selectedKeys: ["7"] },
    }],
  });
  await button("7", true).waitFor();
  const tops = await page.locator("button[aria-pressed]").evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().top));
  assert.equal(tops[0], tops[1]);
  assert.ok(tops[2] > tops[1]);

  await button("7", false).press("Enter");
  await button("7", true).nth(1).waitFor();
  const saved = await context.evaluate(context => context.toSpec());
  assert.deepEqual(saved.filters, []);
  assert.deepEqual(new Set(saved.boards[0].plots[0].state.selectedKeys), new Set(["7", 7]));
  await button("7", true).first().click();
  await button("7", false).waitFor();
  assert.equal(await button("7", true).count(), 1);
});

test("single choices reopen, follow highlights and respect other constraints", async t => {
  const items = [
    { itemId: 7, pressure: 120, loss: 1 },
    { itemId: "7", pressure: 128, loss: 2 },
    { itemId: 9, pressure: 132, loss: 3 },
  ];
  const { page, context, button } = await openStudy(t, {
    id: "study",
    datasets: [{
      id: "runs", items, categoricalProperties: ["pressure"], continuousProperties: ["loss"],
    }],
    filters: [{ id: "cases", datasetId: "runs" }],
    plots: [
      {
        type: "MetaDataButtons",
        data: { filterId: "cases", property: "pressure" },
        layout: { selection: "single", allLabel: "All" },
        state: { selectedKeys: [120] },
      },
      { type: "MetaDataTable", data: { filterId: "cases" } },
    ],
  });
  await button("120", true).waitFor();
  await button("128").click();
  const next = await context.evaluateHandle(async context => {
    const saved = context.toSpec();
    context.dispose();
    const next = new context.constructor();
    const [board] = await next.addSessionFromSpec(saved, { embedded: true });
    board.make(document.querySelector("main"));
    return next;
  });
  await button("128", true).waitFor();
  const rows = page.locator("tbody tr");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 1);
  await button("All").click();
  await rows.nth(2).waitFor();
  await page.getByRole("cell", { name: "128", exact: true }).hover();
  assert.deepEqual(await page.locator("button.highlighted").allTextContents(), ["128"]);
  await page.locator("thead").hover();
  assert.equal(await page.locator("button.highlighted").count(), 0);

  await next.evaluate(context => {
    const filter = context.getFilter("cases");
    filter.prepareState([{ property: "loss", range: [1, 2] }])();
  });
  await button("132").and(page.locator(":disabled")).waitFor();
  await button("120").click();
  await button("120", true).waitFor();
  assert.ok(await button("128").isEnabled());
  await button("All").click();
  await rows.nth(1).waitFor();
  assert.equal(await rows.count(), 2);
  assert.ok(await button("132").isDisabled());
});
