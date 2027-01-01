// Render prose and place one embedded board at each visible dbslice fence.
//
// renderMarkdown owns a single document. Unrecognised languages stay as code.
// Disposing the preview releases its observers, zoom handlers and gestures.

import { markdown, NoteSession, readBlock } from "./markdown.js";

export function renderMarkdown(element, text, readAsset) {
  const ids = new Set();
  element.innerHTML = markdown.render(text);
  const fences = [...element.querySelectorAll("pre > code.language-dbslice")];
  const sources = fences.map(code => code.textContent);
  const note = new NoteSession({ sources, readAsset });
  for (const code of fences) {
    const pre = code.parentElement;
    try {
      const block = readBlock(code.textContent);
      if (block.id !== undefined && ids.has(block.id)) {
        throw new Error(`Duplicate figure ID “${block.id}”.`);
      }
      const view = note.mount(pre.parentElement, block);
      pre.replaceWith(view.element);
      ids.add(block.id);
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
      note.dispose();
      for (const node of nodes) {
        node.remove();
      }
    },
  };
}
