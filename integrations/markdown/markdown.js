// Use the same Markdown rules to find dbslice blocks and render a note.
//
// blockSources returns fence contents in reading order. attachmentPaths and
// embedAttachment keep the editor and command-line exporter in agreement.

import MarkdownIt from "markdown-it";
import { validateGLB } from "dbslice";
import { assetPaths, MAX_ATTACHMENT_BYTES, uniqueBlocks } from "../blocks.js";

export { readBlock, MAX_ATTACHMENT_BYTES } from "../blocks.js";
export { NoteSession } from "../noteSession.js";

export const markdown = new MarkdownIt({ html: false }).disable("image");
markdown.validateLink = url => /^(https?:\/\/|#)/i.test(url);

export function blockSources(text) {
  const sources = [];
  for (const token of markdown.parse(text, {})) {
    if (token.type === "fence" && token.info.trim().split(/\s+/)[0] === "dbslice") {
      sources.push(token.content);
    }
  }
  return sources;
}

export function attachmentPaths(text) {
  const paths = new Set();
  for (const block of uniqueBlocks(blockSources(text))) {
    for (const url of assetPaths(block)) {
      paths.add(url);
    }
  }
  return paths;
}

// The document embeds JSON as text and GLB as base64. Dataset checks the table on load.
export function embedAttachment(url, buffer) {
  // A file can change between the initial size check and the read.
  if (buffer.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error(url + " exceeds 8 MiB.");
  }
  if (/\.json$/i.test(url)) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    try {
      JSON.parse(text);
    } catch {
      throw new TypeError("Invalid JSON in " + url + ".");
    }
    return text;
  }

  const bytes = new Uint8Array(validateGLB(buffer));
  // Limit the number of arguments in each call to String.fromCharCode.
  const chunkBytes = 32768;
  const chunks = [];
  for (let i = 0; i < bytes.length; i += chunkBytes) {
    const chunk = bytes.subarray(i, i + chunkBytes);
    chunks.push(String.fromCharCode(...chunk));
  }
  return btoa(chunks.join(""));
}
