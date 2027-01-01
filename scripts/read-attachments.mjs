// Collect only the local JSON and GLB files used in an offline Markdown document.
//
// readAttachments resolves names relative to the source file. Keep reads inside the
// note's own assets directory, including when a path crosses a symbolic link.

import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { attachmentPaths, embedAttachment, MAX_ATTACHMENT_BYTES } from "dbslice/markdown";

export async function readAttachments(note, text) {
  const paths = attachmentPaths(text);
  const assets = {};
  if (!paths.size) {
    return assets;
  }

  const directory = await realpath(dirname(note));
  for (const url of paths) {
    const path = resolve(directory, url);
    try {
      if (await realpath(path) !== path) {
        throw new Error("Attachments must not use symbolic links.");
      }
      const file = await stat(path);
      if (!file.isFile() || file.size > MAX_ATTACHMENT_BYTES) {
        throw new Error("Expected a regular file up to 8 MiB.");
      }
      const bytes = await readFile(path);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      assets[url] = embedAttachment(url, buffer);
    } catch (error) {
      throw new Error("Cannot embed " + url + ". " + error.message);
    }
  }
  return assets;
}
