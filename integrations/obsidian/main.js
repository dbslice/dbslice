// Display inline dbslice figures in Obsidian's Markdown views.
//
// DbslicePlugin registers the fence and scopes figure IDs to each rendered note.
// FigureBlock owns one figure for the lifetime of its Markdown section.

import { MarkdownRenderChild, Plugin } from "obsidian";
import { mountFigure, validateFigure } from "../../src/figures/index.js";
import { MAX_GLB_BYTES } from "../../src/figures/validateGLB.js";
import { readBoard } from "./boardSpec.js";
import { BoardDocuments } from "./boardDocuments.js";
import { FixedBoard } from "./fixedBoard.js";

export default class DbslicePlugin extends Plugin {
  onload() {
    this.groups = new Map();
    this.documents = new BoardDocuments(this);
    this.registerMarkdownCodeBlockProcessor("dbslice", (source, element, context) => {
      const { docId, sourcePath } = context;
      const readAsset = (url, signal) => readModel(this.app.vault, sourcePath, url, signal);
      context.addChild(new FigureBlock(element, source, docId, sourcePath, this, readAsset));
    });
  }

  onunload() {
    // Disabling the plugin can leave open panes. Stop every child without
    // promoting another copy of a figure while the plugin is closing.
    const groups = [...this.groups.values()];
    this.groups.clear();
    for (const group of groups) {
      for (const block of group) {
        block.unload();
      }
    }
    this.documents.destroy();
  }
}

// validateFigure has already restricted the URL to ./assets/<filename>.glb.
// Resolve it against the note containing the block, even in an embedded note.
async function readModel(vault, sourcePath, url, signal) {
  signal.throwIfAborted();
  const folder = sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1);
  const path = folder + url.slice(2);
  const file = vault.getAbstractFileByPath(path);
  if (!file?.stat) {
    throw new Error("Missing model in the vault at " + path + ".");
  }
  if (file.stat.size > MAX_GLB_BYTES) {
    throw new Error("The model exceeds 8 MiB.");
  }
  const bytes = await vault.readBinary(file);
  signal.throwIfAborted();
  return bytes;
}

class FigureBlock extends MarkdownRenderChild {
  constructor(element, source, docId, sourcePath, plugin, readAsset) {
    super(element);
    this.source = source;
    this.docId = docId;
    this.sourcePath = sourcePath;
    this.groups = plugin.groups;
    this.documents = plugin.documents;
    this.readAsset = readAsset;
  }

  onload() {
    try {
      const spec = JSON.parse(this.source);
      this.figure = spec?.type === "Board" ? readBoard(spec) : validateFigure(spec);
    } catch (error) {
      this.showError(error.message);
      return;
    }

    // Two panes showing the same sourcePath have separate docIds.
    this.key = JSON.stringify([this.docId, this.figure.id]);
    const group = this.groups.get(this.key) ?? new Set();
    group.add(this);
    this.groups.set(this.key, group);
    if (group.size > 1) {
      this.showError(`Duplicate figure ID “${this.figure.id}”.`);
      return;
    }
    this.mount();
  }

  mount() {
    this.containerEl.replaceChildren();
    try {
      this.view = this.figure.type === "Board"
        ? new FixedBoard(this, this.documents)
        : mountFigure(this.containerEl, this.figure, { readAsset: this.readAsset });
    } catch (error) {
      this.showError(error.message);
    }
  }

  showError(message) {
    const doc = this.containerEl.ownerDocument;
    const alert = doc.createElement("p");
    alert.setAttribute("role", "alert");
    alert.textContent = `Cannot draw dbslice figure. ${message}`;
    const original = doc.createElement("pre");
    original.textContent = this.source;
    this.containerEl.replaceChildren(alert, original);
  }

  onunload() {
    this.view?.destroy();
    this.view = null;
    const group = this.groups.get(this.key);
    if (!group) {
      return;
    }
    // An edit can mount a replacement before Obsidian removes the old block.
    const [first] = group;
    group.delete(this);
    if (!group.size) {
      this.groups.delete(this.key);
    } else if (first === this) {
      const [next] = group;
      next.mount();
    }
  }
}
