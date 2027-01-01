// Assemble the same cases as the HTML report in a fresh Obsidian vault.
// Run npm run build first. Obsidian keeps control of plugin activation.

import { access, copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const local = path => new URL(path, import.meta.url);
const pluginFiles = ["main.js", "manifest.json", "styles.css"];
const built = name => local("../../../build/obsidian/" + name);

async function fixture(name) {
  return JSON.parse(await readFile(local("../../fixtures/" + name + ".json"), "utf8"));
}

export async function prepareVault(directory) {
  const { items: cases } = await fixture("hub-loss-29");
  const lean = await fixture("stator-lean");
  const exit = await fixture("stator-exit");
  const items = cases.map(({ itemId, Yp_hub }) => {
    if (!Number.isFinite(lean[itemId]) || !exit[itemId]?.data.length) {
      throw new Error("Missing measurements for " + itemId);
    }
    return { itemId, Yp_hub, compound_lean: lean[itemId] };
  });
  const series = items.map(({ itemId, compound_lean }) => ({
    itemId, label: itemId, cKey: compound_lean, data: exit[itemId].data,
  }));

  for (const name of pluginFiles) {
    await access(built(name));
  }
  await mkdir(directory, { recursive: true });
  if ((await readdir(directory)).length) {
    throw new Error("The demo needs an empty directory. No files changed in " + directory);
  }

  const assets = join(directory, "assets");
  const plugin = join(directory, ".obsidian", "plugins", "dbslice-figures");
  await mkdir(assets);
  await mkdir(plugin, { recursive: true });
  await copyFile(local("Stator.md"), join(directory, "Stator.md"));
  await copyFile(local("Linked.md"), join(directory, "Linked.md"));
  await writeFile(join(assets, "stator.json"), JSON.stringify({ items, series }));
  await copyFile(local("../markdown/assets/run_190.glb"), join(assets, "run_190.glb"));
  for (const name of pluginFiles) {
    await copyFile(built(name), join(plugin, name));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 3) {
    throw new Error("Usage: node test/plot-tests/obsidian-fixed-boards/prepare.mjs <directory>");
  }
  await prepareVault(process.argv[2]);
}
