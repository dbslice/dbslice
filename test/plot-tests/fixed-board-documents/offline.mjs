// Write a single-file copy of this example to stdout after npm run build.
// Both copies run the same plot code and use the same stator fixtures.

import { readFileSync } from "node:fs";
import { rollup } from "rollup";
import { fileURLToPath } from "node:url";

const local = path => new URL(path, import.meta.url);
const read = path => readFileSync(local(path), "utf8");

const bundle = await rollup({ input: fileURLToPath(local("report.js")) });
const { output } = await bundle.generate({ format: "es" });
await bundle.close();

// Keep the loaders unchanged. Each local fixture becomes an embedded data URL.
let script = output[0].code;
for (const path of [
  "../../fixtures/hub-loss-29.json",
  "../../fixtures/stator-lean.json",
  "../../fixtures/stator-exit.json",
  "../markdown/assets/run_190.glb",
]) {
  if (!script.includes(path)) {
    throw new Error("Missing reference to " + path);
  }
  const type = path.endsWith(".glb") ? "model/gltf-binary" : "application/json";
  const bytes = readFileSync(local(path));
  script = script.replaceAll(path, "data:" + type + ";base64," + bytes.toString("base64"));
}
script = script.replace(/<(?=\/?script\b|!--)/gi, "\\x3c");

const html = read("index.html")
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, path) => {
    return "<style>" + read(path) + "</style>";
  })
  .replace('<script type="module" src="report.js"></script>', () => {
    return '<script type="module">' + script + '</script>';
  });
process.stdout.write(html);
