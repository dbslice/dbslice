// Exercise the editable Markdown note and reopen both kinds of HTML download.
//
// Check the selected case IDs inside each bin so a round trip cannot silently
// replace a subset with different cases. The HTML documents open offline.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { openPage } from "./fixtures.mjs";

const viewer = "/build/markdown-viewer.html";
const sample = readFileSync("test/plot-tests/markdown/stator.md", "utf8");
const model = "test/plot-tests/markdown/assets/run_190.glb";
const firstSixteen = Array.from({ length: 16 }, (_, i) => "run_" + (190 + i));

function scratch(t) {
  const directory = mkdtempSync(join(tmpdir(), "dbslice-note-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

async function download(page, label) {
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: label, exact: true }).click();
  return event;
}

async function selectedCases(page) {
  await page.evaluate(() => new Promise(requestAnimationFrame));
  // The first histogram bin can be empty even when the selection is populated.
  await page.locator("#main .gbars .bar").first().waitFor({ state: "attached" });
  return page.locator("#main .gbars .bar").evaluateAll(bars =>
    bars.flatMap(bar => bar.__data__.map(row => row.itemId)).sort());
}

async function openOffline(page, path) {
  const remote = [];
  await page.unrouteAll();
  await page.context().setOffline(true);
  page.on("request", request => {
    if (!request.url().startsWith("file:")) {
      remote.push(request.url());
    }
  });
  await page.goto(pathToFileURL(path).href);
  return remote;
}

async function checkModel(page) {
  await page.getByRole("button", { name: "Reset view" }).waitFor();
  const canvas = page.locator("body > canvas.dbslice-canvas");
  await canvas.waitFor();
  assert.equal(await canvas.count(), 1);
  assert.equal(await canvas.evaluate(el => !!el.getContext("webgl2")), true);
  const bytes = JSON.parse(await page.locator("#models").textContent());
  assert.deepEqual(Object.keys(bytes), ["./assets/run_190.glb"]);
  assert.deepEqual(Buffer.from(bytes["./assets/run_190.glb"], "base64"), readFileSync(model));
}

test("a note opens with six figures and keeps the selected cases on narrow screens", async t => {
  const page = await openPage(t, viewer);
  await checkModel(page);
  assert.equal(await page.locator("#main .dbslice-figure").count(), 6);
  assert.equal(await page.locator("#source").inputValue(), sample);
  assert.deepEqual(await selectedCases(page), firstSixteen);

  // The example should inherit the same steel blue as dbsliceAI.
  for (const id of ["hub-loss-29", "separation"]) {
    const bar = page.locator(`[data-figure-id="${id}"] .bar`).first();
    const style = await bar.evaluate(node => {
      const { fill, fillOpacity } = getComputedStyle(node);
      return [fill, fillOpacity];
    });
    assert.deepEqual(style, ["rgb(70, 130, 180)", "0.7"]);
  }

  await page.setViewportSize({ width: 320, height: 780 });
  await page.waitForFunction(() => {
    const overlay = document.querySelector(".gbrush .overlay");
    return overlay.width.baseVal.value < 300;
  });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  const ticks = page.locator('[data-figure-id="hub-loss-29"] .axis-x .tick text');
  const labels = await ticks.evaluateAll(nodes => nodes.map(node => {
    const { left, right } = node.getBoundingClientRect();
    return { left, right };
  }));
  assert.ok(labels.length >= 2);
  for (let i = 1; i < labels.length; i++) {
    assert.ok(labels[i].left > labels[i - 1].right + 4);
  }
  assert.deepEqual(await selectedCases(page), firstSixteen);
  await page.getByRole("button", { name: "All cases", exact: true }).first().click();
  assert.equal((await selectedCases(page)).length, 29);
  await page.getByRole("button", { name: "Saved range" }).click();
  assert.deepEqual(await selectedCases(page), firstSixteen);
  assert.equal(await page.locator("#source").inputValue(), sample);
});

test("edit, save and reopen the source, then take the edited figures offline", async t => {
  const directory = scratch(t);
  const page = await openPage(t, viewer);
  await page.getByRole("button", { name: "Edit Markdown" }).click();
  const source = page.locator("#source");
  const edited = sample.replace(/^# .+$/m, "# A second reading");
  await source.fill(edited);
  await page.getByRole("button", { name: "Preview" }).click();
  assert.equal(await page.locator("#main h1").textContent(), "A second reading");
  assert.deepEqual(await selectedCases(page), firstSixteen);

  // Trying to open another note must give the writer a chance to keep the edit.
  let prompt;
  page.once("dialog", dialog => {
    prompt = dialog.message();
    return dialog.dismiss();
  });
  await page.locator("#file").setInputFiles("test/plot-tests/markdown/stator.md");
  assert.match(prompt, /Discard unsaved changes/);
  assert.equal(await source.inputValue(), edited);

  const note = await download(page, "Save Markdown");
  const notePath = join(directory, "investigation.md");
  await note.saveAs(notePath);
  assert.equal(readFileSync(notePath, "utf8"), edited);
  await page.locator("#file").setInputFiles(notePath);
  await page.getByText("investigation.md", { exact: true }).waitFor();
  assert.equal(await source.inputValue(), edited);

  // Opening another note must never silently reuse a same-named model.
  await page.locator(".dbslice-figure [role=alert]").filter({ hasText: "run_190.glb" }).waitFor();
  assert.equal(await page.locator("canvas").count(), 0);
  await page.locator("#export").click();
  assert.match(await page.locator("#status").textContent(), /run_190.glb/);
  await page.locator("#attachment").setInputFiles(model);
  await page.locator("body > canvas.dbslice-canvas").waitFor();
  assert.equal(await page.locator("#choose").isVisible(), false);

  // A transient brush change should not replace the saved range in the export.
  await page.getByRole("button", { name: "All cases", exact: true }).first().click();
  assert.equal((await selectedCases(page)).length, 29);
  const html = await download(page, "Export HTML");
  assert.equal(html.suggestedFilename(), "investigation.html");
  const path = join(directory, html.suggestedFilename());
  await html.saveAs(path);
  const remote = await openOffline(page, path);
  assert.equal(await page.locator("#main h1").textContent(), "A second reading");
  assert.equal(await page.locator("#main .dbslice-figure").count(), 6);
  await checkModel(page);
  assert.deepEqual(await selectedCases(page), firstSixteen);
  await page.getByRole("button", { name: "All cases", exact: true }).first().click();
  assert.equal((await selectedCases(page)).length, 29);

  // Brush inside the gap between the two groups, then recover the author's range.
  const brush = page.locator("#main .gbrush .overlay");
  await brush.scrollIntoViewIfNeeded();
  const bounds = await brush.boundingBox();
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(bounds.x + 0.60 * bounds.width, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 0.72 * bounds.width, y, { steps: 6 });
  await page.mouse.up();
  assert.deepEqual(await selectedCases(page), []);
  await page.getByRole("button", { name: "Saved range" }).click();
  assert.deepEqual(await selectedCases(page), firstSixteen);
  assert.deepEqual(remote, []);
});

test("CLI export preserves hostile text and isolates an invalid block", async t => {
  const directory = scratch(t);
  const input = join(directory, "input.md");
  const output = join(directory, "output.html");
  const literal = "</script><script>window.unexpected = true</script>";
  const markdown = [
    "# Notes",
    "",
    literal,
    "",
    "![remote](https://example.org/remote.png)",
    "[unsafe](javascript:window.unexpected=true)",
    "",
    "```json",
    "{ \"language\": \"dbslice\" }",
    "```",
    "",
    "```dbslice",
    "{ bad JSON }",
    "```",
    "",
    sample,
    sample.match(/^```dbslice\r?\n[\s\S]*?^```/m)[0],
  ].join("\n");
  writeFileSync(input, markdown);
  mkdirSync(join(directory, "assets"));
  copyFileSync(model, join(directory, "assets", "run_190.glb"));
  execFileSync(process.execPath, ["scripts/export-figures.mjs", input, output]);
  rmSync(join(directory, "assets"), { recursive: true });

  const page = await openPage(t, viewer);
  await page.locator("#main .dbslice-figure").first().waitFor();
  const remote = await openOffline(page, output);
  assert.equal(await page.evaluate(() => window.unexpected), undefined);
  assert.equal(JSON.parse(await page.locator("#note").textContent()), markdown);
  const alerts = await page.locator("#main [role=alert]").allTextContents();
  assert.equal(alerts.length, 2);
  assert.match(alerts[1], /Duplicate figure ID .hub-loss-29/);
  assert.equal(await page.locator("#main img, #main a[href^='javascript:']").count(), 0);
  assert.equal(await page.locator("#main pre code.language-json").count(), 1);
  assert.equal(await page.locator("#main pre code.language-dbslice").count(), 2);
  assert.equal(await page.locator("#main .dbslice-figure").count(), 6);
  await checkModel(page);
  assert.deepEqual(await selectedCases(page), firstSixteen);
  assert.deepEqual(remote, []);
});

test("removing a model block also removes its bytes from the exported note", async t => {
  const directory = scratch(t);
  const page = await openPage(t, viewer);
  await checkModel(page);
  await page.getByRole("button", { name: "Edit Markdown" }).click();
  await page.locator("#source").fill("# A note without the attachment");
  const html = await download(page, "Export HTML");
  const path = join(directory, "prose.html");
  await html.saveAs(path);
  // Save the edit before navigating away from the viewer.
  await download(page, "Save Markdown");
  const remote = await openOffline(page, path);
  assert.equal(await page.locator("#models").textContent(), "{}");
  assert.equal(await page.locator("canvas").count(), 0);
  assert.deepEqual(remote, []);
});
