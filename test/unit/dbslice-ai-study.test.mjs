// Open a dbsliceAI study through an in-memory host and a normal dbslice session.
// Only the selected cases should need their profile or model files.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Context } from "dbslice";
import { readStudy } from "../../integrations/dbsliceAI.js";

const profile = { extractId: "loss", type: "line", description: "Exit loss", path: "lines/${itemId}.json" };
const model = { extractId: "blade", type: "glb", description: "Stator", path: "blades/${itemId}.glb" };
const image = { extractId: "plane", type: "image", description: "Exit plane", path: "images/${itemId}.png" };
const config = {
  metaData: { path: "metadata/rows.json", config: {} },
  extracts: [profile, image, model],
};
const items = [
  { itemId: "01", label: "First", lean: 0, group: "A", partial: 2, _private: 1, embeddings: [0] },
  { itemId: "case 2", label: "Second", lean: 8, group: "B", _private: 2, embeddings: [1] },
];

test("a saved study reopens with the same sources and reads only the selected profiles", async t => {
  const first = [{ x: 0.03, y: 0 }];
  const second = [{ x: 0.04, y: 1 }];
  const files = {
    "config/config.json": JSON.stringify(config),
    "metadata/rows.json": { items },
    "lines/01.json": first,
    "lines/case 2.json": new TextEncoder().encode(JSON.stringify({ label: "Exit", data: second })).buffer,
    "blades/case 2.glb": new ArrayBuffer(8),
  };
  const reads = [];
  const { dataset, readAsset } = await readStudy({
    id: "stator",
    readAsset(path) {
      reads.push(path);
      return files[path];
    },
  });
  assert.equal(dataset.url, config.metaData.path);
  assert.deepEqual(dataset.continuousProperties, ["lean"]);
  assert.deepEqual(dataset.categoricalProperties, ["group"]);
  assert.deepEqual(dataset.sources.map(s => [s.id, s.type, s.urlTemplate]), [
    ["loss", "lineSeries", profile.path], ["blade", "gltf", model.path],
  ]);

  async function open(spec) {
    const context = new Context();
    t.after(() => context.dispose());
    const [board] = await context.addSessionFromSpec(spec, { readAsset });
    const plot = board.boxes[0].component;
    plot.requestUpdate = () => {};
    plot.initBindings();
    return { context, plot };
  }
  const line = { type: "LineSeries", data: { filterId: "cases", sourceId: "loss" } };
  const state = [{ property: "lean", range: [0, 0] }];
  const { context, plot } = await open({
    datasets: [dataset],
    filters: [{ id: "cases", datasetId: "stator", state }],
    boards: [{ id: "profiles", plots: [line] }],
  });
  assert.deepEqual(reads, ["config/config.json", "metadata/rows.json"]);
  assert.equal(await plot.getData(), true);
  assert.deepEqual(plot.data.series, [{ itemId: "01", label: "First", data: first }]);

  plot.filter.prepareState([{ property: "lean", range: [8, 8] }], { replace: true })();
  const copy = await open(context.toSpec());
  assert.equal(await copy.plot.getData(), true);
  assert.deepEqual(copy.plot.data.series, [{ itemId: "case 2", label: "Second", data: second }]);
  assert.deepEqual(await readAsset("blades/case%202.glb"), files["blades/case 2.glb"]);
  await assert.rejects(readAsset("lines/03.json"), /Unknown study asset/);
  await assert.rejects(readAsset("../outside.json"), /Unknown study asset/);
  await assert.rejects(readAsset("lines/01.json", AbortSignal.abort()), { name: "AbortError" });
  assert.deepEqual(reads.slice(2), ["lines/01.json", "lines/case 2.json", "blades/case 2.glb"]);
});

test("the reader rejects ambiguous case IDs and paths outside the study", async () => {
  const read = (settings, rows) => readStudy({
    id: "stator",
    readAsset: path => path === "config/config.json" ? settings : { items: rows },
  });
  for (const itemId of ["01", "", 1]) {
    await assert.rejects(read(config, [items[0], { ...items[1], itemId }]), /itemId/i);
  }
  await assert.rejects(read({ ...config, extracts: [profile, profile] }, items), /extractId/);
  for (const path of ["../outside.json", "/absolute.json", "https://example.org/rows.json"]) {
    await assert.rejects(read({ ...config, metaData: { path, config: {} } }, items), /path/);
  }
  const unsafe = { ...profile, path: "../profiles/${itemId}.json" };
  await assert.rejects(read({ ...config, extracts: [unsafe] }, items), /path/);
  await assert.rejects(read(config, [{ itemId: "../outside" }]), /path/);
});
