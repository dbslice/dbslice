// Display inline dbslice figures in Obsidian's Markdown views.
//
// DbslicePlugin registers the fence and scopes figure IDs to each rendered note.
// FigureBlock owns one figure for the lifetime of its Markdown section.

import { MarkdownRenderChild, Plugin } from "obsidian";
import { mountFigure, readFigure } from "../../src/figures/index.js";

export default class DbslicePlugin extends Plugin {
  onload() {
    this.groups = new Map();
    this.registerMarkdownCodeBlockProcessor("dbslice", (source, element, context) => {
      context.addChild(new FigureBlock(element, source, context.docId, this.groups));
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
  }
}

class FigureBlock extends MarkdownRenderChild {
  constructor(element, source, docId, groups) {
    super(element);
    this.source = source;
    this.docId = docId;
    this.groups = groups;
  }

  onload() {
    try {
      this.figure = readFigure(this.source);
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
      this.view = mountFigure(this.containerEl, this.figure);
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
