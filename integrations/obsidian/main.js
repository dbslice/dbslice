// Render dbslice fences in Obsidian's Markdown views.
//
// DbslicePlugin registers the processor. FigureBlock owns a section and
// handles overlapping replacements while Obsidian edits the note.

import { MarkdownRenderChild, Plugin } from "obsidian";
import { readBlock } from "dbslice/markdown";
import { BoardDocuments } from "./boardDocuments.js";

export default class DbslicePlugin extends Plugin {
  onload() {
    this.documents = new BoardDocuments(this);
    this.registerMarkdownCodeBlockProcessor("dbslice", (source, element, context) => {
      context.addChild(new FigureBlock(element, source, context, this.documents));
    });
  }

  onunload() {
    this.documents.destroy();
  }
}

class FigureBlock extends MarkdownRenderChild {
  constructor(element, source, context, documents) {
    super(element);
    this.source = source;
    this.context = context;
    this.documents = documents;
  }

  onload() {
    try {
      this.figure = readBlock(this.source);
    } catch (error) {
      this.showError(error.message);
      return;
    }

    const element = this.containerEl;
    const win = element.ownerDocument.defaultView ?? window;
    this.host = this.documents.forWindow(win);
    this.host.blocks.add(this);

    // Obsidian can keep Live Preview and Reading view in the same pane.
    // Only the visible copy may claim the authored ID in that pane's session.
    const sync = () => {
      const visible = element.isConnected && element.clientWidth > 0;
      if (visible && !this.note) {
        this.attach();
      } else if (!visible && this.note?.view) {
        this.detach();
      }
    };
    this.observer = new win.ResizeObserver(sync);
    this.observer.observe(element);
    sync();
  }

  attach() {
    try {
      this.note = this.documents.attach(this.host, this.containerEl, this.context);
    } catch (error) {
      this.showError(error.message);
      return;
    }

    // Context declarations have no ID and can occupy separate fences.
    this.key = this.figure.id ?? this;
    const { groups } = this.note;
    const group = groups.get(this.key) ?? new Set();
    group.add(this);
    groups.set(this.key, group);
    if (group.size > 1) {
      this.showError(`Duplicate figure ID “${this.figure.id}”.`);
      return;
    }
    this.mount();
  }

  mount() {
    this.containerEl.replaceChildren();
    try {
      this.view = this.note.session.mount(this.containerEl, this.figure);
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
    this.observer?.disconnect();
    this.host?.blocks.delete(this);
    this.detach();
  }

  detach() {
    this.view?.destroy();
    this.view = null;
    const note = this.note;
    this.note = null;
    const group = note?.groups.get(this.key);
    if (!group) {
      return;
    }
    // An edit can mount a replacement before Obsidian removes the old block.
    const [first] = group;
    group.delete(this);
    if (!group.size) {
      this.documents.detach(note, this.key);
    } else if (first === this) {
      const [next] = group;
      next.mount();
    }
  }
}
