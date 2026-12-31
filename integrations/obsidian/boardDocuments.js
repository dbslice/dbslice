// Keep selections alive while Obsidian recycles Markdown sections.
//
// BoardDocument owns a context per open view. BoardDocuments shares one lazy
// WebGL manager across that window's views and releases it after they close.

import { Context } from "../../src/core/Context.js";
import { Dataset } from "../../src/core/model/Dataset.js";
import { WebGLManager } from "../../src/core/services/WebGLManager.js";
import { readCases } from "./boardSpec.js";

let nextDocument = 0;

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
  constructor(view, path, vault, host) {
    this.view = view;
    this.file = view?.file;
    this.host = host;
    this.path = path;
    this.table = loadTable(vault, path);
    this.blocks = new Set();
  }

  start(items) {
    if (this.context) {
      return;
    }
    const dataset = new Dataset({ data: items });
    dataset.applyOptions();
    this.context = new Context({
      idPrefix: "dbslice" + nextDocument++,
      webgl: this.host.webgl,
    });
    this.context.addDataset(dataset, "cases");
  }

  filterFor({ id, data, plots }) {
    // An unnamed filter belongs only to its own board, even if another
    // board's explicit filterId happens to match this board's id.
    const key = data.filterId === undefined ? "board:" + id : "filter:" + data.filterId;
    const filter = this.context.getOrCreateFilter(key, "cases");
    for (const plot of plots) {
      const colour = plot.data.cProperty;
      if (colour && !Object.hasOwn(filter.categoricalUniqueValues, colour)) {
        // Numeric lean is both a scatter coordinate and a colour key.
        const { data: rows } = this.context.getDataset("cases");
        filter.categoricalUniqueValues[colour] = [...new Set(rows.map(row => row[colour]))];
      }
    }
    return filter;
  }

  destroy() {
    for (const block of this.blocks) {
      block.destroy();
    }
    this.context?.dispose();
  }
}

export class BoardDocuments {
  constructor(plugin) {
    this.plugin = plugin;
    this.notes = new Map();
    this.windows = new Map();
    this.nextWindowId = 0;
    const workspace = plugin.app?.workspace;
    if (workspace) {
      for (const event of ["layout-change", "file-open", "active-leaf-change"]) {
        plugin.registerEvent(workspace.on(event, () => this.updateViews()));
      }
      plugin.registerEvent(workspace.on("window-close", (_, win) => this.closeWindow(win)));
    }
  }

  forWindow(win) {
    let host = this.windows.get(win);
    if (!host) {
      host = {
        id: this.nextWindowId++,
        groups: new Map(),
        webgl: new WebGLManager({ window: win }),
        close: () => this.closeWindow(win),
      };
      this.windows.set(win, host);
      win.addEventListener("pagehide", host.close);
    }
    return host;
  }

  attach(block) {
    const { workspace, vault } = this.plugin.app;
    const { element, sourcePath, spec, docId } = block;
    const view = workspace?.getLeavesOfType("markdown")
      .find(leaf => leaf.view.containerEl.contains(element))?.view;
    const host = this.forWindow(element.ownerDocument.defaultView);
    const key = view ?? JSON.stringify([host.id, docId]);
    const folder = sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1);
    const path = folder + spec.data.url.slice(2);
    let note = this.notes.get(key);
    const moved = note && (note.host !== host || note.file !== view?.file);
    const replaced = note && !note.blocks.size && note.path !== path;
    if (moved || replaced) {
      this.close(key);
      note = null;
    }
    if (!note) {
      note = new BoardDocument(view, path, vault, host);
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

  updateViews() {
    const leaves = this.plugin.app.workspace.getLeavesOfType("markdown");
    for (const [key, note] of this.notes) {
      if (note.view && (note.view.file !== note.file || !leaves.some(l => l.view === note.view))) {
        this.close(key);
      }
    }
    // Switching tabs can hide or reveal a model without resizing its board.
    for (const host of this.windows.values()) {
      host.webgl.requestRender();
    }
  }

  close(key) {
    const note = this.notes.get(key);
    this.notes.delete(key);
    note.destroy();
  }

  closeWindow(win) {
    const host = this.windows.get(win);
    if (!host) {
      return;
    }
    this.windows.delete(win);
    win.removeEventListener("pagehide", host.close);

    // Prevent pending replacements from mounting while the window closes.
    const groups = [...host.groups.values()];
    host.groups.clear();
    for (const group of groups) {
      for (const block of group) {
        block.unload();
      }
    }
    for (const [key, note] of this.notes) {
      if (note.host === host) {
        this.close(key);
      }
    }
    host.webgl.dispose();
  }

  destroy() {
    for (const win of this.windows.keys()) {
      this.closeWindow(win);
    }
  }
}
