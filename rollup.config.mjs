// Build the board library, standalone renderers and document integrations.
//
// The default export lists each bundle. offlineViewer embeds the Markdown reader
// in one HTML file. obsidianAssets copies the plugin's manifest and stylesheet.

import { readFileSync } from "node:fs";
import resolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import replace from "@rollup/plugin-replace";
import nodePolyfills from "rollup-plugin-polyfill-node";
import postcss from "rollup-plugin-postcss";
import { figureDocument } from "./integrations/markdown/figure-document.js";
import { readModels } from "./scripts/read-models.mjs";
import { modelPaths } from "./integrations/markdown/markdown.js";

// Inline the reader, local example and styles so the editor works on file://.
const exampleNote = "test/plot-tests/markdown/stator.md";
const offlineViewer = {
  name: "markdown-viewer",
  buildStart() {
    this.addWatchFile(exampleNote);
    for (const url of modelPaths(readFileSync(exampleNote, "utf8"))) {
      this.addWatchFile("test/plot-tests/markdown/" + url);
    }
    this.addWatchFile("integrations/markdown/reader.css");
    this.addWatchFile("integrations/markdown/toolbar.html");
  },
  async generateBundle(options, bundle) {
    const note = readFileSync(exampleNote, "utf8");
    const assets = await readModels(exampleNote, note);
    const css = readFileSync("integrations/markdown/reader.css", "utf8");
    const toolbar = readFileSync("integrations/markdown/toolbar.html", "utf8");
    const source = figureDocument(note, bundle["markdown.js"].code, css, { toolbar, assets });
    this.emitFile({ type: "asset", fileName: "markdown-viewer.html", source });
  },
};

const obsidianAssets = {
  name: "obsidian-assets",
  buildStart() {
    for (const fileName of ["manifest.json", "styles.css"]) {
      const path = "integrations/obsidian/" + fileName;
      this.addWatchFile(path);
      this.emitFile({ type: "asset", fileName, source: readFileSync(path) });
    }
  },
};

// Plot definitions also export board components. Standalone hosts only use
// the renderers, so leave the board bases and Crossfilter out.
const standalone = {
  external: [/\/(Svg|WebGL)PlotBase\.js$/, /\/core\/model\/Dataset\.js$/],
  treeshake: { moduleSideEffects: "no-external" },
};

export default [
  {
    input: "src/index.js",
    output: { file: "build/dbslice.js", format: "esm" },
    plugins: [
      nodePolyfills(),
      postcss({ extensions: [".css"] }),
      resolve(),
      commonjs(),
      replace({ preventAssignment: true, "process.env.NODE_ENV": JSON.stringify("development") }),
    ],
  },
  {
    ...standalone,
    input: "src/renderers/index.js",
    output: { file: "build/renderers.js", format: "esm" },
    plugins: [resolve()],
  },
  {
    ...standalone,
    // Keep the SVG reader self-contained. Its dynamic import loads the
    // optional WebGL entry point only when a figure requests it.
    input: "src/figures/index.js",
    makeAbsoluteExternalsRelative: false,
    external: [...standalone.external, "../webgl.js"],
    output: {
      file: "build/figures.js",
      format: "esm",
      paths: { "../webgl.js": "./webgl.js" },
    },
    plugins: [resolve()],
  },
  {
    ...standalone,
    input: "src/webgl.js",
    output: { file: "build/webgl.js", format: "esm" },
    plugins: [resolve()],
  },
  {
    ...standalone,
    input: "integrations/markdown/viewer.js",
    output: { file: "build/markdown.js", format: "iife", inlineDynamicImports: true },
    plugins: [resolve({ browser: true }), commonjs(), offlineViewer],
  },
  {
    input: "integrations/obsidian/main.js",
    external: ["obsidian"],
    output: {
      file: "build/obsidian/main.js",
      format: "cjs",
      exports: "default",
      inlineDynamicImports: true,
    },
    plugins: [resolve(), commonjs(), obsidianAssets],
  },
];

