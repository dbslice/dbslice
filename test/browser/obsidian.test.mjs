// Run the distributed CommonJS plugin in Chrome. Simulate the Obsidian lifecycle,
// fence registration and vault API. dbslice reads and draws the real data.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { openPage } from "./fixtures.mjs";

async function openPlugin(t) {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.evaluate(() => {
    class Plugin {
      registerMarkdownCodeBlockProcessor(language, handler) {
        this.language = language;
        this.handler = handler;
      }
    }

    class MarkdownRenderChild {
      constructor(containerEl) {
        this.containerEl = containerEl;
      }

      unload() {
        this.onunload();
      }
    }

    window.module = { exports: {} };
    window.require = name => {
      if (name !== "obsidian") {
        throw new Error(`Unexpected dependency ${name}`);
      }
      return { Plugin, MarkdownRenderChild };
    };
  });
  // Obsidian executes a CommonJS module in its own scope. A global script
  // would expose all of D3's private names on the host window.
  const bundle = readFileSync("build/obsidian/main.js", "utf8");
  await page.addScriptTag({ content: `(function (module, require) {\n${bundle}\n})(window.module, window.require);` });
  const language = await page.evaluate(() => {
    window.plugin = new window.module.exports();
    plugin.onload();
    window.openBlock = (id, docId, source, sourcePath = "stator.md") => {
      const section = document.createElement("section");
      section.id = id;
      document.querySelector("main").append(section);
      plugin.handler(source, section, {
        sourcePath,
        docId,
        addChild(child) {
          section.block = child;
          child.onload();
        },
      });
      return section.block;
    };
    return plugin.language;
  });
  assert.equal(language, "dbslice");
  return page;
}

async function selectedIds(section) {
  await section.locator(".gbars .bar").first().waitFor({ state: "attached" });
  return section.locator(".gbars .bar").evaluateAll(bars =>
    bars.flatMap(bar => bar.__data__.map(row => row.itemId)).sort()
  );
}

test("Obsidian renders each note independently and releases its figures on edits", async t => {
  const manifest = JSON.parse(readFileSync("build/obsidian/manifest.json", "utf8"));
  assert.equal(manifest.id, "dbslice-figures");
  const page = await openPlugin(t);
  const markdown = readFileSync("test/plot-tests/markdown/stator.md", "utf8");
  const figures = Array.from(markdown.matchAll(/^```dbslice\r?\n([\s\S]+?)^```/gm),
    match => JSON.parse(match[1]));
  const histogram = figures.find(figure => figure.type === "MetaDataHistogram");
  const all = JSON.stringify({ ...histogram, state: { range: [] } });
  const subset = JSON.stringify(histogram);
  const ids = histogram.data.items.map(row => row.itemId).sort();
  const lower = Array.from({ length: 16 }, (_, i) => "run_" + (190 + i));

  await page.evaluate(({ all, subset }) => {
    openBlock("original", "left", subset);
    openBlock("duplicate", "left", all);
    openBlock("other", "right", subset);
  }, { all, subset });
  const original = page.locator("#original");
  const duplicate = page.locator("#duplicate");
  const other = page.locator("#other");
  assert.deepEqual(await selectedIds(original), lower);
  assert.deepEqual(await selectedIds(other), lower);
  assert.match(await duplicate.locator("[role=alert]").textContent(), /Duplicate figure ID/);
  assert.equal(await duplicate.locator("pre").textContent(), all);
  await original.getByRole("button", { name: "All cases", exact: true }).click();
  assert.deepEqual(await selectedIds(original), ids);
  assert.deepEqual(await selectedIds(other), lower);

  // Editing the same block may briefly leave both old and new children alive.
  await original.evaluate(section => section.block.unload());
  assert.equal(await original.locator("svg").count(), 0);
  assert.deepEqual(await selectedIds(duplicate), ids);
  assert.equal(await duplicate.locator("[role=alert]").count(), 0);
  assert.deepEqual(await selectedIds(other), lower);

  await duplicate.evaluate(section => section.block.unload());
  await page.evaluate(source => openBlock("reopened", "left", source), subset);
  assert.deepEqual(await selectedIds(page.locator("#reopened")), lower);
  await page.evaluate(() => plugin.onunload());
  assert.equal(await page.locator("svg").count(), 0);
});

test("Obsidian displays invalid blocks as text without consuming the figure ID", async t => {
  const page = await openPlugin(t);
  const figure = {
    version: 1,
    id: "example",
    type: "MetaDataHistogram",
    data: { property: "loss", items: [{ itemId: 1, loss: 0 }] },
  };
  const invalid = JSON.stringify({ ...figure, "<img src=x>": "unexpected" });
  await page.evaluate(({ figure, invalid }) => {
    openBlock("bad", "left", invalid);
    openBlock("good", "left", JSON.stringify(figure));
  }, { figure, invalid });
  assert.match(await page.locator("#bad [role=alert]").textContent(), /<img src=x>/);
  assert.equal(await page.locator("#bad pre").textContent(), invalid);
  assert.equal(await page.locator("img").count(), 0);
  assert.deepEqual(await selectedIds(page.locator("#good")), [1]);
  await page.evaluate(() => plugin.onunload());
});

const model = JSON.stringify({
  version: 1,
  id: "geometry",
  type: "GLTFViewer",
  data: { itemId: "run_190", url: "./assets/run_190.glb" },
  layout: { title: "Stator", cameraDirection: [1, 1, 0], cameraUp: [0, 0, 1] },
});

test("Obsidian reads the model beside its note and isolates missing or oversized files", async t => {
  const page = await openPlugin(t);
  const reads = await page.evaluate(async source => {
    const response = await fetch("/test/plot-tests/markdown/assets/run_190.glb");
    const buffer = await response.arrayBuffer();
    const paths = [];
    const vault = {
      getAbstractFileByPath(path) {
        if (path === "Design notes/Stator/assets/run_190.glb") {
          return { path, stat: { size: buffer.byteLength } };
        }
        if (path === "Large/assets/run_190.glb") {
          return { path, stat: { size: 9 * 1024 * 1024 } };
        }
        return null;
      },
      async readBinary(file) {
        paths.push(file.path);
        return buffer;
      },
    };
    plugin.app = { vault };
    const valid = openBlock("valid", "A", source, "Design notes/Stator/Stator.md");
    const missing = openBlock("missing", "B", source);
    const large = openBlock("large", "C", source, "Large/stator.md");
    await Promise.all([valid.view.ready, missing.view.ready, large.view.ready]);
    return paths;
  }, model);
  assert.deepEqual(reads, ["Design notes/Stator/assets/run_190.glb"]);
  assert.match(await page.locator("#missing [role=alert]").textContent(), /vault at assets\//);
  assert.match(await page.locator("#large [role=alert]").textContent(), /8 MiB/);
  assert.equal(await page.locator("#valid canvas").count(), 1);
  await page.locator("#valid").getByRole("button", { name: "Reset view" }).click();
  await page.evaluate(() => plugin.onunload());
  assert.equal(await page.locator("canvas").count(), 0);
});

test("Obsidian can close a section during an outstanding vault read", async t => {
  const page = await openPlugin(t);
  const result = await page.evaluate(async source => {
    let finish;
    const vault = {
      getAbstractFileByPath(path) {
        return { path, stat: { size: 256 } };
      },
      readBinary() {
        return new Promise(resolve => { finish = resolve; });
      },
    };
    plugin.app = { vault };
    const block = openBlock("pending", "A", source);
    const { element, ready } = block.view;
    block.unload();
    finish(new ArrayBuffer(256));
    await ready;
    plugin.onunload();
    return [element.isConnected, element.querySelectorAll("canvas, [role=alert]").length];
  }, model);
  assert.deepEqual(result, [false, 0]);
});
