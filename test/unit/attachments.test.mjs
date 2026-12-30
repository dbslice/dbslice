// Only referenced, local model files may travel with a Markdown export.

import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { modelPaths } from "../../integrations/markdown/markdown.js";
import { readModels } from "../../scripts/read-models.mjs";

function block(id, url) {
  const body = JSON.stringify({ version: 1, type: "GLTFViewer", id, data: { url } });
  return ["```dbslice", body, "```"].join("\n");
}

test("ignore duplicate IDs, invalid paths and code examples when collecting models", () => {
  const text = [
    block("a", "./assets/a.glb"),
    block("a", "./assets/duplicate.glb"),
    block("b", "./assets/a.glb"),
    block("bad", "../outside.glb"),
    "````markdown",
    block("example", "./assets/example.glb"),
    "````",
  ].join("\n");
  assert.deepEqual([...modelPaths(text)], ["./assets/a.glb"]);
});

test("a CLI export rejects missing, malformed and linked attachments", async t => {
  const folder = await mkdtemp(join(tmpdir(), "dbslice-assets-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const note = join(folder, "note.md");
  const model = join(folder, "assets", "test.glb");
  const text = block("test", "./assets/test.glb");
  await mkdir(join(folder, "assets"));
  await assert.rejects(readModels(note, text), /Cannot embed .*test.glb/);
  await writeFile(model, "invalid");
  await assert.rejects(readModels(note, text), /Invalid GLB/);
  await rm(model);
  const original = join(folder, "outside.glb");
  await copyFile("test/plot-tests/markdown/assets/run_190.glb", original);
  await symlink(original, model);
  await assert.rejects(readModels(note, text), /symbolic links/);
});
