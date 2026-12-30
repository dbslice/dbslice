// Collect only the model attachments used in an offline Markdown document.
//
// readModels resolves names relative to the source file. Keep reads inside the
// note's own assets directory, including when a path crosses a symbolic link.

import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { modelPaths } from "../integrations/markdown/markdown.js";
import { MAX_GLB_BYTES, validateGLB } from "../src/figures/validateGLB.js";

export async function readModels(note, text) {
  const paths = modelPaths(text);
  const assets = {};
  if (!paths.size) {
    return assets;
  }

  const directory = await realpath(dirname(note));
  for (const url of paths) {
    const path = resolve(directory, url);
    try {
      if (await realpath(path) !== path) {
        throw new Error("Model attachments must not use symbolic links.");
      }
      const file = await stat(path);
      if (!file.isFile() || file.size > MAX_GLB_BYTES) {
        throw new Error("Expected a GLB file up to 8 MiB.");
      }
      const bytes = await readFile(path);
      validateGLB(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      assets[url] = bytes.toString("base64");
    } catch (error) {
      throw new Error("Cannot embed " + url + ". " + error.message);
    }
  }
  return assets;
}
