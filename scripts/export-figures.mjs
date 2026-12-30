// Turn an inline dbslice Markdown note into a self-contained HTML file.
//
// Run node scripts/export-figures.mjs input.md output.html after npm run build.

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { figureDocument } from "../integrations/markdown/figure-document.js";

const [input, output] = process.argv.slice(2);
if (!input || !output || process.argv.length !== 4 || resolve(input) === resolve(output)) {
  console.error("Usage: node scripts/export-figures.mjs input.md output.html");
  process.exitCode = 1;
} else {
  const [markdown, bundle, css] = await Promise.all([
    readFile(input, "utf8"),
    readFile(new URL("../build/markdown.js", import.meta.url), "utf8"),
    readFile(new URL("../integrations/markdown/reader.css", import.meta.url), "utf8"),
  ]);
  await writeFile(output, figureDocument(markdown, bundle, css), "utf8");
  console.log("Wrote " + output);
}
