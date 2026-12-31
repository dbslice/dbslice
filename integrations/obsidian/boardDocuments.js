// Keep a dataset and its named filters alive while Obsidian recycles sections.
// A Markdown view owns the context. Closing the view releases its WebGL renderer.

import { Context } from "../../src/core/Context.js";
import { Dataset } from "../../src/core/model/Dataset.js";
import { readCases } from "./boardSpec.js";

let nextDocument = 0;

// board-box uses document-wide selectors. Two panes may both have a board-0.
class NoteContext extends Context {
  prefix = "dbslice" + nextDocument++ + "_";

  get getNewBoardId() {
    return this.prefix + super.getNewBoardId;
  }
}

async function loadTable(vault, path) {
  const file = vault.getAbstractFileByPath(path);
  if (!file?.stat) {
    throw new Error("Missing dataset in the vault at " + path + ".");
  }
  if (file.stat.size > 8 * 1024 * 1024) {
    throw new Error("The dataset exceeds 8 MiB.");
  }
  return readCases(await vault.read(file));
}

class BoardDocument {
  constructor(view, path, vault) {
    this.view = view;
    this.file = view?.file;
    this.path = path;
    this.table = loadTable(vault, path);
    this.blocks = new Set();
    this.filters = new Map();
  }

  start(items) {
    if (this.context) {
      return;
    }
    this.context = new NoteContext();
    this.dataset = new Dataset({ data: items });
    this.dataset.applyOptions();
    this.context.addDataset(this.dataset);
  }

  attachCanvas(frame) {
    if (!this.renderer) {
      this.renderer = this.context.sharedState.services.renderer;
      this.renderer.domElement.removeAttribute("id");
    } else if (this.renderer.domElement.parentNode) {
      throw new Error("Only one model board can share this note's canvas.");
    }
    const canvas = this.renderer.domElement;
    frame.append(canvas);
    return canvas;
  }

  filterFor({ id, data, plots }) {
    // An unnamed filter belongs only to its own board, even if another
    // board's explicit filterId happens to match this board's id.
    const key = data.filterId === undefined ? "board:" + id : "filter:" + data.filterId;
    if (!this.filters.has(key)) {
      const filter = this.dataset.createFilter();
      this.context.addFilter(filter);
      this.filters.set(key, filter);
    }
    const filter = this.filters.get(key);
    for (const plot of plots) {
      const colour = plot.data.cProperty;
      if (colour && !Object.hasOwn(filter.categoricalUniqueValues, colour)) {
        // Numeric lean is both a scatter coordinate and a colour key.
        filter.categoricalUniqueValues[colour] = [...new Set(this.dataset.data.map(r => r[colour]))];
      }
    }
    return filter;
  }

  destroy() {
    for (const block of this.blocks) {
      block.destroy();
    }
    this.renderer?.domElement.remove();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
  }
}

export class BoardDocuments {
  constructor(plugin) {
    this.plugin = plugin;
    this.notes = new Map();
    const workspace = plugin.app?.workspace;
    if (workspace) {
      for (const event of ["layout-change", "file-open"]) {
        plugin.registerEvent(workspace.on(event, () => this.closeInactiveViews()));
      }
    }
  }

  attach(block) {
    const { workspace, vault } = this.plugin.app;
    const { element, sourcePath, spec, docId } = block;
    const view = workspace?.getLeavesOfType("markdown")
      .find(leaf => leaf.view.containerEl.contains(element))?.view;
    const key = view ?? docId;
    const folder = sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1);
    const path = folder + spec.data.url.slice(2);
    let note = this.notes.get(key);
    if (note && (note.file !== view?.file || (!note.blocks.size && note.path !== path))) {
      this.close(key);
      note = null;
    }
    if (!note) {
      note = new BoardDocument(view, path, vault);
      this.notes.set(key, note);
    }
    if (note.path !== path) {
      throw new Error("Boards in this note must use the same dataset.");
    }
    note.blocks.add(block);
    block.detach = () => {
      note.blocks.delete(block);
      // Detached previews without a Markdown view live only as long as
      // their blocks. A real pane may temporarily have no rendered sections.
      if (!note.blocks.size && (!view || !note.context) && this.notes.get(key) === note) {
        this.close(key);
      }
    };
    return note;
  }

  closeInactiveViews() {
    const leaves = this.plugin.app.workspace.getLeavesOfType("markdown");
    for (const [key, note] of this.notes) {
      if (note.view && (note.view.file !== note.file || !leaves.some(l => l.view === note.view))) {
        this.close(key);
      }
    }
  }

  close(key) {
    const note = this.notes.get(key);
    this.notes.delete(key);
    note.destroy();
  }

  destroy() {
    for (const key of this.notes.keys()) {
      this.close(key);
    }
  }
}
