// Render prose first, then replace each dbslice fence with its own figure.
//
// renderMarkdown owns a single document. Unrecognised languages stay as code.
// Disposing the preview releases its observers, zoom handlers and gestures.

import MarkdownIt from "markdown-it";
import { mountFigure, readFigure } from "../../src/figures/index.js";

// Never execute HTML or load resources from a note. Allow explicit navigation
// to web links and document anchors only.
const markdown = new MarkdownIt({ html: false }).disable("image");
markdown.validateLink = url => /^(https?:\/\/|#)/i.test(url);

export function renderMarkdown(element, text) {
  const ids = new Set();
  const figures = [];
  element.innerHTML = markdown.render(text);
  for (const code of element.querySelectorAll("pre > code.language-dbslice")) {
    const pre = code.parentElement;
    try {
      const definition = readFigure(code.textContent);
      if (ids.has(definition.id)) {
        throw new Error(`Duplicate figure ID “${definition.id}”.`);
      }
      const view = mountFigure(pre.parentElement, definition);
      pre.replaceWith(view.element);
      figures.push(view);
      ids.add(definition.id);
    } catch (error) {
      const alert = element.ownerDocument.createElement("p");
      alert.setAttribute("role", "alert");
      alert.textContent = "Cannot draw dbslice figure. " + error.message;
      pre.before(alert);
    }
  }

  const nodes = Array.from(element.childNodes);
  return {
    destroy() {
      for (const figure of figures) {
        figure.destroy();
      }
      for (const node of nodes) {
        node.remove();
      }
    },
  };
}
