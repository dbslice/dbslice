// Use the same Markdown rules to locate attached models and to render the note.
//
// Only validated GLB figures can request an attachment. Raw HTML, external
// images and automatic requests from arbitrary Markdown remain disabled.

import MarkdownIt from "markdown-it";
import { readFigure } from "../../src/figures/readFigure.js";

export const markdown = new MarkdownIt({ html: false }).disable("image");
markdown.validateLink = url => /^(https?:\/\/|#)/i.test(url);

export function modelPaths(text) {
  const paths = new Set();
  const ids = new Set();
  for (const token of markdown.parse(text, {})) {
    if (token.type !== "fence" || token.info.trim().split(/\s+/)[0] !== "dbslice") {
      continue;
    }
    let figure;
    try {
      figure = readFigure(token.content);
    } catch {
      // The preview shows the error and original source at the affected block.
      continue;
    }
    if (ids.has(figure.id)) {
      continue;
    }
    ids.add(figure.id);
    if (figure.type === "GLTFViewer") {
      paths.add(figure.data.url);
    }
  }
  return paths;
}
