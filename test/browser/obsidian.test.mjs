// Run the distributed CommonJS plugin in Chrome. Simulate the Obsidian lifecycle,
// fence registration and vault API. dbslice reads and draws the real data.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareVault } from "../plot-tests/obsidian-fixed-boards/prepare.mjs";
import { openPage } from "./fixtures.mjs";

async function openPlugin(t, withWorkspace = false) {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.addStyleTag({ path: "build/obsidian/styles.css" });
  await page.evaluate(() => {
    class Plugin {
      registerEvent() {}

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
  const language = await page.evaluate(withWorkspace => {
    window.plugin = new window.module.exports();
    const leaves = [];
    if (withWorkspace) {
      const events = new Map();
      const file = { path: "Study/Stator.md" };
      plugin.app = { workspace: {
        getLeavesOfType: () => leaves,
        on: (name, callback) => events.set(name, callback),
      } };
      window.openPane = (docId, containerEl) => {
        const view = { file, containerEl };
        leaves.push({ docId, view });
        return view;
      };
      window.closePane = docId => {
        const index = leaves.findIndex(leaf => leaf.docId === docId);
        if (index < 0) {
          throw new Error("Pane was already closed.");
        }
        leaves.splice(index, 1);
        events.get("layout-change")();
      };
      window.closeWindow = win => events.get("window-close")({}, win);
    }
    plugin.onload();
    window.openBlock = (id, docId, source, sourcePath = "stator.md", container) => {
      const main = document.querySelector("main");
      if (withWorkspace && !leaves.length) {
        openPane(undefined, main);
      }
      const leaf = leaves.find(entry => entry.docId === docId);
      const parent = container ?? leaf?.view.containerEl ?? main;
      const section = parent.ownerDocument.createElement("section");
      section.id = id;
      parent.append(section);
      plugin.handler(source, section, {
        sourcePath,
        docId,
        getSectionInfo: () => leaf?.view.sectionInfo ?? null,
        addChild(child) {
          section.block = child;
          child.onload();
        },
      });
      return section.block;
    };
    return plugin.language;
  }, withWorkspace);
  assert.equal(language, "dbslice");
  return page;
}

function fenceSources(markdown) {
  return Array.from(markdown.matchAll(/^```dbslice\r?\n([\s\S]+?)^```/gm), match => match[1]);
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
  const figures = fenceSources(markdown).map(source => JSON.parse(source));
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
  await page.evaluate(() => new Promise(requestAnimationFrame));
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
  assert.equal(await page.locator("body > canvas.dbslice-canvas").count(), 1);
  assert.equal(await page.locator("#valid .plot-area").count(), 1);
  await page.locator("#valid").getByRole("button", { name: "Reset view" }).click();
  await page.evaluate(() => plugin.onunload());
  assert.equal(await page.locator("canvas").count(), 0);
});

test("Obsidian can close a section during an outstanding vault read", async t => {
  const page = await openPlugin(t);
  await page.evaluate(source => {
    const vault = {
      getAbstractFileByPath(path) {
        return { path, stat: { size: 256 } };
      },
      readBinary() {
        return new Promise(resolve => {
          window.finish = resolve;
        });
      },
    };
    plugin.app = { vault };
    openBlock("pending", "A", source);
  }, model);
  await page.waitForFunction(() => window.finish !== undefined);
  const result = await page.evaluate(async () => {
    const block = document.querySelector("#pending").block;
    const { element, ready } = block.view;
    block.unload();
    finish(new ArrayBuffer(256));
    await ready;
    plugin.onunload();
    return [element.isConnected, element.querySelectorAll("canvas, [role=alert]").length];
  });
  assert.deepEqual(result, [false, 0]);
});

async function openBoardNote(t, withWorkspace) {
  const directory = mkdtempSync(join(tmpdir(), "dbslice-vault-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  await prepareVault(directory);
  const markdown = readFileSync(join(directory, "Stator.md"), "utf8");
  const blocks = fenceSources(markdown).map(source => JSON.parse(source));
  const data = readFileSync(join(directory, "assets/stator.json"), "utf8");
  const page = await openPlugin(t, withWorkspace);
  await page.route("**/test/vault/run_190.glb", route =>
    route.fulfill({ path: join(directory, "assets/run_190.glb") }));
  await page.evaluate(({ blocks, data }) => {
    window.boards = Object.fromEntries(blocks.map(board => [board.id, board]));
    window.reads = [];
    const vault = {
      getAbstractFileByPath(path) {
        if (path === "Study/assets/stator.json" || path === "Study/assets/run_190.glb") {
          return { path, stat: { size: data.length } };
        }
        return null;
      },
      async read(file) {
        reads.push(file.path);
        return data;
      },
      async readBinary(file) {
        reads.push(file.path);
        return (await fetch("/test/vault/run_190.glb")).arrayBuffer();
      },
    };
    plugin.app = { ...plugin.app, vault };
    window.openBoard = (id, docId, board) =>
      openBlock(id, docId, JSON.stringify(board), "Study/Stator.md");
  }, { blocks, data });
  return page;
}

async function caseIds(page, selector, count) {
  await page.waitForFunction(({ selector, count }) =>
    document.querySelectorAll(selector).length === count, { selector, count });
  return page.locator(selector).evaluateAll(marks => marks.map(mark => mark.__data__.itemId).sort());
}

async function checkOrbit(page, selector) {
  const section = page.locator(selector);
  const plot = section.locator(".dbslice-model .plot-area");
  const reset = section.getByRole("button", { name: "Reset view" });
  await reset.waitFor();
  await section.locator(".dbslice-board").scrollIntoViewIfNeeded();
  const initial = await plot.screenshot();
  const { x, y, width, height } = await plot.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 55, y + height / 2 - 9, { steps: 5 });
  await page.mouse.up();
  assert.ok(!initial.equals(await plot.screenshot()));
  await reset.click();
  assert.ok(initial.equals(await plot.screenshot()));
}

test("a later Context fence supplies earlier boards independently in each pane", async t => {
  const page = await openBoardNote(t, true);
  const markdown = readFileSync("test/plot-tests/obsidian-fixed-boards/Linked.md", "utf8");
  const [profiles, comparison, , context] = fenceSources(markdown);
  await page.evaluate(({ markdown, profiles, comparison }) => {
    const main = document.querySelector("main");
    const left = document.createElement("article");
    const right = document.createElement("article");
    main.append(left, right);
    const editor = openPane("left", left);
    window.noteText = markdown;
    editor.getViewData = () => noteText;
    const preview = openPane("right", right);
    preview.sectionInfo = { text: markdown };

    // The Context and GLB fences have not been rendered in either pane.
    for (const id of ["left", "right"]) {
      openBlock(id + "-lines", id, profiles, "Study/Stator.md");
      openBlock(id + "-overview", id, comparison, "Study/Stator.md");
    }
  }, { markdown, profiles, comparison });
  const selected = await caseIds(page, "#left-overview .point", 16);
  assert.deepEqual(await caseIds(page, "#left-lines .plot-series", 16), selected);
  assert.deepEqual(await caseIds(page, "#right-lines .plot-series", 16), selected);
  const overview = page.locator("#left-overview");
  await overview.getByRole("button", { name: "All cases" }).click();
  const all = await caseIds(page, "#left-lines .plot-series", 29);

  await page.evaluate(({ context, profiles }) => {
    const declarations = openBlock("declarations", "left", context, "Study/Stator.md");
    declarations.unload();
    document.getElementById("left-lines").block.unload();
    document.getElementById("left-overview").block.unload();
    noteText += "\nA change to the prose.\n";
    openBlock("recycled", "left", profiles, "Study/Stator.md");
  }, { context, profiles });
  assert.deepEqual(await caseIds(page, "#recycled .plot-series", 29), all);
  assert.deepEqual(await page.evaluate(() => reads), [
    "Study/assets/stator.json", "Study/assets/stator.json",
  ]);
  assert.equal(await page.locator("canvas, [role=alert]").count(), 0);

  // Changing the dataset declaration must also update a surviving profile section.
  await page.evaluate(context => {
    const declaration = JSON.parse(context);
    declaration.datasets = [{
      id: "stator",
      items: [{ itemId: "new", Yp_hub: 0.03, compound_lean: 0 }],
      series: [{ itemId: "new", data: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }],
    }];
    const replacement = JSON.stringify(declaration);
    noteText = noteText.replace(context, replacement + "\n");
    openBlock("changed", "left", replacement, "Study/Stator.md");
  }, context);
  assert.deepEqual(await caseIds(page, "#recycled .plot-series", 1), ["new"]);
  assert.equal(await page.locator("#changed .board, [role=alert]").count(), 0);
  await page.evaluate(() => closePane("left"));
  assert.deepEqual(await caseIds(page, "#right-lines .plot-series", 16), selected);
  await page.evaluate(() => plugin.onunload());
});

test("Obsidian shares cases by document and links only boards naming the same filter", async t => {
  const page = await openBoardNote(t);
  await page.evaluate(() => {
    // Reading view can encounter the profiles before the board with the brush.
    openBoard("lines", "left", boards.profiles);
    openBoard("overview", "left", boards.comparison);
    openBoard("model", "left", boards.geometry);
    const independent = structuredClone(boards.profiles);
    independent.id = "independent";
    independent.data.filterId = "other";
    openBoard("apart", "left", independent);
    openBoard("second", "right", boards.comparison);
  });
  const all = await caseIds(page, "#lines .plot-series", 29);
  assert.deepEqual(await caseIds(page, "#overview .point", 29), all);
  const overview = page.locator("#overview");
  const outlines = await overview.locator(".board-box").evaluateAll(nodes =>
    nodes.map(node => getComputedStyle(node).boxShadow.includes("inset")));
  assert.deepEqual(outlines, [true, true]);
  await overview.getByRole("button", { name: "Saved range" }).click();
  const lower = Array.from({ length: 16 }, (_, i) => "run_" + (190 + i));
  assert.deepEqual(await caseIds(page, "#lines .plot-series", 16), lower);
  assert.deepEqual(await caseIds(page, "#overview .point", 16), lower);
  assert.deepEqual(await caseIds(page, "#apart .plot-series", 29), all);
  assert.deepEqual(await caseIds(page, "#second .point", 29), all);

  const curve = page.locator('#lines [series-name="run_190"] .line');
  await curve.dispatchEvent("mouseover");
  const point = '#overview .point[item-id="run_190"]';
  await page.waitForFunction(selector =>
    document.querySelector(selector).style.stroke === "red", point);
  await curve.dispatchEvent("mouseout");

  // Replace the histogram first, then recreate the profiles after a gap.
  await page.evaluate(() => {
    openBoard("edited", "left", boards.comparison);
    document.querySelector("#overview").block.unload();
  });
  assert.deepEqual(await caseIds(page, "#edited .point", 16), lower);
  assert.equal(await overview.locator(".board").count(), 0);
  await page.locator("#lines").evaluate(section => section.block.unload());
  await page.evaluate(() => { openBoard("again", "left", boards.profiles); });
  assert.deepEqual(await caseIds(page, "#again .plot-series", 16), lower);
  await page.locator("#edited").getByRole("button", { name: "All cases" }).click();
  assert.deepEqual(await caseIds(page, "#again .plot-series", 29), all);
  await checkOrbit(page, "#model");
  assert.deepEqual(await page.evaluate(() => reads.sort()), [
    "Study/assets/run_190.glb", "Study/assets/stator.json", "Study/assets/stator.json",
  ]);
  await page.evaluate(() => plugin.onunload());
  assert.equal(await page.locator(".board, svg, canvas").count(), 0);
});

test("several model sections in one note share a canvas and can close independently", async t => {
  const page = await openBoardNote(t, true);
  await page.evaluate(() => {
    openBoard("first", "note", boards.geometry);
    openBoard("second", "note", { ...boards.geometry, id: "second-geometry" });
  });
  await page.getByRole("button", { name: "Reset view" }).nth(1).waitFor();
  assert.equal(await page.locator(".board").count(), 2);
  assert.equal(await page.locator("canvas").count(), 1);
  await page.evaluate(() => document.getElementById("first").block.unload());
  assert.equal(await page.locator(".board").count(), 1);
  await checkOrbit(page, "#second");
  await page.evaluate(() => plugin.onunload());
  assert.equal(await page.locator(".board, canvas, [role=alert]").count(), 0);
});

test("SVG boards can filter, resize and close a pane without WebGL", async t => {
  const page = await openBoardNote(t, true);
  await page.evaluate(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    window.webglRequests = 0;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) {
        webglRequests++;
        return null;
      }
      return getContext.call(this, type, ...args);
    };
    openBoard("overview", "note", boards.comparison);
    openBoard("lines", "note", boards.profiles);
  });
  await page.getByRole("button", { name: "Saved range" }).click();
  await page.setViewportSize({ width: 540, height: 780 });
  const selected = await caseIds(page, ".point", 16);
  assert.deepEqual(await caseIds(page, ".plot-series", 16), selected);
  await page.evaluate(() => {
    closePane();
    plugin.onunload();
  });
  assert.equal(await page.evaluate(() => webglRequests), 0);
  assert.equal(await page.locator(".board, canvas, [role=alert]").count(), 0);
});

test("hidden Live Preview and Reading view can alternate in one pane", async t => {
  const page = await openBoardNote(t, true);
  await page.evaluate(() => {
    const editor = document.createElement("div");
    editor.id = "editor";
    editor.hidden = true;
    const main = document.querySelector("main");
    main.append(editor);
    openPane("reading", main);
    const source = JSON.stringify(boards.comparison);
    openBlock("live-copy", "live", source, "Study/Stator.md", editor);
    openBoard("reading-copy", "reading", boards.comparison);
  });
  await caseIds(page, "#reading-copy .point", 29);
  await page.locator("#reading-copy").getByRole("button", { name: "Saved range" }).click();
  const selection = await caseIds(page, "#reading-copy .point", 16);
  await page.evaluate(() => {
    document.getElementById("reading-copy").hidden = true;
    document.getElementById("editor").hidden = false;
  });
  assert.deepEqual(await caseIds(page, "#live-copy .point", 16), selection);
  assert.equal(await page.locator(".board").count(), 1);
  assert.equal(await page.locator("[role=alert]").count(), 0);
  assert.deepEqual(await page.evaluate(() => reads), ["Study/assets/stator.json"]);
});

test("A pane retains the selection through an empty preview and releases it on close", async t => {
  const page = await openBoardNote(t, true);
  await page.evaluate(() => { openBoard("original", "before", boards.comparison); });
  await page.getByRole("button", { name: "Saved range" }).click();
  const selected = await caseIds(page, ".point", 16);
  await page.evaluate(() => document.querySelector("#original").block.unload());
  assert.equal(await page.locator(".board").count(), 0);
  await page.evaluate(() => { openBoard("again", "after", boards.profiles); });
  assert.deepEqual(await caseIds(page, ".plot-series", 16), selected);
  assert.deepEqual(await page.evaluate(() => reads), ["Study/assets/stator.json"]);
  await page.evaluate(() => { openBoard("model", "after", boards.geometry); });
  await page.getByRole("button", { name: "Reset view" }).waitFor();
  await page.evaluate(() => {
    window.oldContext = document.querySelector("body > canvas").getContext("webgl2");
    closePane();
  });
  assert.equal(await page.locator(".board, svg").count(), 0);
  assert.equal(await page.evaluate(() => oldContext.isContextLost()), false);
  await page.evaluate(() => plugin.onunload());
  await page.waitForFunction(() => oldContext.isContextLost());
  assert.equal(await page.locator("canvas").count(), 0);
});

// The renderer clears its drawing buffer after each frame. Inspect the actual
// composited window, including the blank strips above and below both panes.
async function modelPixels(page) {
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const png = await page.screenshot();
  return page.evaluate(async source => {
    const image = new Image();
    image.src = "data:image/png;base64," + source;
    await image.decode();
    const target = new OffscreenCanvas(image.width, image.height).getContext("2d");
    target.drawImage(image, 0, 0);

    const counts = { outside: 0 };
    for (const pane of document.querySelectorAll("article")) {
      const { left, top, bottom, width } = pane.getBoundingClientRect();
      const { data } = target.getImageData(left, 0, width, image.height);
      counts[pane.id] = 0;
      for (let i = 0; i < data.length; i += 4) {
        const y = Math.floor(i / (4 * width));
        if (y < top || y >= bottom) {
          // Even the grey model background must be clipped at the pane edges.
          if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) {
            counts.outside++;
          }
        } else if (Math.abs(data[i] - data[i + 2]) > 30) {
          counts[pane.id]++;
        }
      }
    }
    return counts;
  }, png.toString("base64"));
}

test("two panes share a canvas, clip on scroll and keep independent filters", async t => {
  const page = await openBoardNote(t, true);
  await page.addStyleTag({ content: `
    main { display: flex; gap: 24px; margin-top: 200px; }
    article { width: 640px; height: 520px; overflow: auto; }
    section[id$="-model"] { padding-block: 320px 540px; }
  ` });
  await page.evaluate(() => {
    for (const id of ["left", "right"]) {
      const pane = document.createElement("article");
      pane.id = id;
      document.querySelector("main").append(pane);
      openPane(id, pane);
      openBoard(id + "-data", id, boards.comparison);
    }
    window.scrollModel = (id, offset) => {
      const pane = document.getElementById(id);
      const plot = pane.querySelector(".dbslice-model .plot-area");
      pane.scrollTop += plot.getBoundingClientRect().top - pane.getBoundingClientRect().top - offset;
    };
  });
  await page.locator("#left").getByRole("button", { name: "Saved range" }).click();
  await caseIds(page, "#left .point", 16);
  await caseIds(page, "#right .point", 29);
  assert.equal(await page.locator("canvas").count(), 0);

  await page.evaluate(() => {
    openBoard("left-model", "left", boards.geometry);
    openBoard("right-model", "right", boards.geometry);
  });
  await page.getByRole("button", { name: "Reset view" }).nth(1).waitFor();
  assert.equal(await page.locator("canvas").count(), 1);
  const canvas = page.locator("body > canvas");
  assert.deepEqual(await canvas.boundingBox(), { x: 0, y: 0, ...page.viewportSize() });
  const ids = await page.locator(".board").evaluateAll(nodes => nodes.map(node => node.id));
  assert.equal(new Set(ids).size, 4);
  await page.evaluate(() => {
    window.sharedGL = document.querySelector("body > canvas").getContext("webgl2");
    scrollModel("left", 50);
    scrollModel("right", 50);
  });
  const both = await modelPixels(page);
  assert.ok(both.left > 1000 && both.right > 1000);
  assert.equal(both.outside, 0);

  // Cropping the top in one pane and the bottom in the other must leave the
  // stationary model untouched. No explicit render request on either scroll.
  await page.evaluate(() => scrollModel("left", -220));
  const cropped = await modelPixels(page);
  assert.ok(cropped.left > 0 && cropped.left < both.left);
  assert.equal(cropped.right, both.right);
  assert.equal(cropped.outside, 0);
  await page.evaluate(() => scrollModel("right", 300));
  const partial = await modelPixels(page);
  assert.equal(partial.left, cropped.left);
  assert.ok(partial.right > 0 && partial.right < both.right);
  assert.equal(partial.outside, 0);

  await page.evaluate(() => closePane("left"));
  assert.equal(await page.locator("#left .board").count(), 0);
  assert.deepEqual(await modelPixels(page), { ...partial, left: 0 });
  await checkOrbit(page, "#right-model");
  await caseIds(page, "#right .point", 29);

  // Reopen the left pane and close the right. The surviving view still uses
  // the very same canvas, regardless of which pane created it first.
  await page.evaluate(() => {
    const pane = document.getElementById("left");
    pane.replaceChildren();
    openPane("reopened", pane);
    openBoard("again-model", "reopened", boards.geometry);
  });
  await page.locator("#again-model").getByRole("button", { name: "Reset view" }).waitFor();
  await page.evaluate(() => closePane("right"));
  assert.equal(await page.locator("#right .board").count(), 0);
  assert.ok(await canvas.evaluate(element => element === sharedGL.canvas));
  await checkOrbit(page, "#again-model");
  await page.evaluate(() => plugin.onunload());
  await page.waitForFunction(() => sharedGL.isContextLost());
  assert.equal(await page.locator(".board, canvas, [role=alert]").count(), 0);
});

test("a pop-out owns a separate canvas and releases it on window close", async t => {
  const page = await openBoardNote(t, true);
  const opened = page.waitForEvent("popup");
  await page.evaluate(() => {
    window.popout = window.open("about:blank", "_blank", "width=740,height=720");
  });
  const popup = await opened;
  popup.setDefaultTimeout(8000);
  const errors = [];
  popup.on("pageerror", error => errors.push(error.message));
  t.after(() => popup.close());
  await popup.addStyleTag({ path: "build/obsidian/styles.css" });
  await page.evaluate(() => {
    openPane("main", document.querySelector("main"));
    openPane("popout", popout.document.body);
    openBoard("home-model", "main", boards.geometry);
    openBoard("away-model", "popout", boards.geometry);
  });
  await page.getByRole("button", { name: "Reset view" }).waitFor();
  await checkOrbit(popup, "#away-model");
  assert.equal(await page.locator("body > canvas").count(), 1);
  assert.equal(await popup.locator("body > canvas").count(), 1);
  await page.evaluate(() => {
    window.popoutGL = popout.document.querySelector("body > canvas").getContext("webgl2");
    closeWindow(popout);
  });
  await page.waitForFunction(() => popoutGL.isContextLost());
  assert.equal(await popup.locator("canvas, .board").count(), 0);
  assert.deepEqual(errors, []);
  await checkOrbit(page, "#home-model");
  await page.evaluate(() => plugin.onunload());
  assert.equal(await page.locator("canvas, .board").count(), 0);
});

test("Obsidian rejects invalid board attachments and leaves sibling boards intact", async t => {
  const page = await openBoardNote(t);
  await page.evaluate(() => {
    const invalid = structuredClone(boards.comparison);
    invalid.data.url = "./assets/../private.json";
    openBoard("escape", "left", invalid);
    plugin.app.vault.readBinary = async () => new ArrayBuffer(100);
    openBoard("badModel", "left", boards.geometry);
    openBoard("lines", "left", boards.profiles);
  });
  assert.match(await page.locator("#escape [role=alert]").textContent(), /local dataset/);
  assert.match(await page.locator("#badModel [role=alert]").textContent(), /Invalid GLB/);
  await caseIds(page, "#lines .plot-series", 29);
  await page.evaluate(() => {
    plugin.app.vault.read = async () => JSON.stringify({ items: [], series: [] });
    openBoard("badData", "right", boards.comparison);
  });
  await page.locator("#badData [role=alert]").waitFor();
  assert.equal(await page.locator(".board").count(), 1);
  assert.equal(await page.locator("canvas").count(), 0);
  await page.evaluate(() => {
    plugin.app.vault.read = async () => JSON.stringify({
      items: [{ itemId: "case", Yp_hub: 0.04, compound_lean: 0 }], series: [],
    });
    openBoard("badProfiles", "third", boards.profiles);
    openBoard("valid", "third", boards.comparison);
  });
  await page.locator("#badProfiles [role=alert]").waitFor();
  assert.deepEqual(await caseIds(page, "#valid .point", 1), ["case"]);
  await page.evaluate(() => plugin.onunload());
});

test("Obsidian can hide or remove a board before its dataset arrives", async t => {
  const page = await openBoardNote(t);
  await page.evaluate(() => {
    const vault = plugin.app.vault;
    const read = vault.read;
    vault.read = file => new Promise(resolve => {
      window.finishRead = () => resolve(read(file));
    });
    openBoard("pending", "left", boards.comparison);
    openBoard("hidden", "left", boards.profiles);
  });
  await page.waitForFunction(() => window.finishRead !== undefined);
  await page.evaluate(() => {
    document.querySelector("#pending").block.unload();
    document.querySelector("#hidden").hidden = true;
    finishRead();
  });
  await page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator("#pending .dbslice-board, .board, canvas, [role=alert]").count(), 0);
  await page.locator("#hidden").evaluate(section => { section.hidden = false; });
  await caseIds(page, "#hidden .plot-series", 29);
  await page.evaluate(() => plugin.onunload());
});
