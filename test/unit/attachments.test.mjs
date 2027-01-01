// Only referenced, local JSON tables and models may travel with a Markdown export.

import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { attachmentPaths, blockSources } from "dbslice/markdown";
import { readAttachments } from "../../scripts/read-attachments.mjs";

function fence(block) {
  return ["```dbslice", JSON.stringify(block), "```"].join("\n");
}

test("discovery reads dbslice fences in order, including forward declarations", () => {
  const board = {
    type: "Board",
    id: "profiles",
    plots: [{ type: "LineSeries", data: { filterId: "cases" } }],
  };
  const context = {
    type: "Context",
    datasets: [{ id: "stator", url: "./assets/stator.json" }],
    filters: [{ id: "cases", datasetId: "stator" }],
  };
  const text = [
    fence(board),
    "````markdown",
    fence({ type: "Context", datasets: [{ id: "example", url: "./assets/example.json" }] }),
    "````",
    fence(context),
  ].join("\n");
  assert.deepEqual(blockSources(text).map(source => JSON.parse(source)), [board, context]);
  assert.deepEqual([...attachmentPaths(text)], ["./assets/stator.json"]);
});

test("ignore duplicate IDs and invalid paths when collecting attachments", () => {
  const model = (id, url) => fence({ version: 1, type: "GLTFViewer", id, data: { url } });
  const text = [
    model("a", "./assets/a.glb"),
    model("a", "./assets/duplicate.glb"),
    model("b", "./assets/a.glb"),
    model("bad", "../outside.glb"),
    fence({ type: "Context", datasets: [{ id: "bad", url: "./assets/../outside.json" }] }),
    fence({ type: "Context", datasets: [{ id: "remote", url: "https://example.org/data.json" }] }),
    fence({ type: "Context", datasets: [{ id: "study", url: "./assets/cases.json" }] }),
    fence({ type: "Context", datasets: [{ id: "other", url: "./assets/other.json" }] }),
  ].join("\n");
  assert.deepEqual([...attachmentPaths(text)], [
    "./assets/a.glb", "./assets/cases.json", "./assets/other.json",
  ]);
});

test("the CLI reads only referenced JSON and rejects malformed or oversized tables", async t => {
  const folder = await mkdtemp(join(tmpdir(), "dbslice-table-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "assets"));
  const note = join(folder, "note.md");
  const table = join(folder, "assets", "study.JSON");
  const text = fence({
    type: "Board",
    id: "overview",
    datasets: [{ id: "study", url: "./assets/study.JSON" }],
    filters: [{ id: "cases", datasetId: "study" }],
    plots: [{ type: "MetaDataHistogram", data: { filterId: "cases", property: "loss" } }],
  });
  const rows = JSON.stringify([{ itemId: "case °1", loss: 0.1 }]);
  await writeFile(table, rows);
  await writeFile(join(folder, "assets", "unused.json"), "invalid");
  assert.deepEqual(await readAttachments(note, text), { "./assets/study.JSON": rows });
  await writeFile(table, "invalid");
  await assert.rejects(readAttachments(note, text), /Invalid JSON/);
  await truncate(table, 8 * 1024 * 1024 + 1);
  await assert.rejects(readAttachments(note, text), /8 MiB/);
});

test("a CLI export rejects missing, malformed and linked attachments", async t => {
  const folder = await mkdtemp(join(tmpdir(), "dbslice-assets-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const note = join(folder, "note.md");
  const model = join(folder, "assets", "test.glb");
  const text = fence({
    version: 1, type: "GLTFViewer", id: "test", data: { url: "./assets/test.glb" },
  });
  await mkdir(join(folder, "assets"));
  await assert.rejects(readAttachments(note, text), /Cannot embed .*test.glb/);
  await writeFile(model, "invalid");
  await assert.rejects(readAttachments(note, text), /Invalid GLB/);
  await rm(model);
  const original = join(folder, "outside.glb");
  await copyFile("test/plot-tests/markdown/assets/run_190.glb", original);
  await symlink(original, model);
  await assert.rejects(readAttachments(note, text), /symbolic links/);
});
