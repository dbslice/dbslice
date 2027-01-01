// Give each open Markdown view one Context, independent of section lifetimes.
//
// NoteSession discovers shared declarations in reading order. Only mounted
// sections own boards. Closing the view cancels outstanding dataset reads.

import { Context, filterSelections } from "dbslice";
import { asBoard, checkAttachment, uniqueBlocks } from "./blocks.js";
import { boardControls } from "./boardControls.js";
import { boardStyle } from "./boardStyle.js";

let nextNote = 0;

function declarations(sources) {
  const boards = [];
  const resources = { datasets: [], filters: [], dimensions: [] };
  for (const block of uniqueBlocks(sources)) {
    if (block.type === "Board" && !block.data) {
      boards.push(block);
    }
    for (const key of Object.keys(resources)) {
      resources[key].push(...(block[key] ?? []));
    }
  }

  // Include constraints from controls Obsidian has not mounted yet.
  const selections = filterSelections(boards);
  for (const filter of resources.filters) {
    if (selections.has(filter.id)) {
      filter.state = [...(filter.state ?? []), ...selections.get(filter.id)];
    }
  }
  return resources;
}

// Register unrelated tables independently. Grouping declarations by name lets
// the session reader reject duplicates before either attachment is opened.
async function registerResources(context, resources, readAsset) {
  const errors = new Map();
  for (const key of ["datasets", "dimensions", "filters"]) {
    const groups = Map.groupBy(resources[key], entry => entry.id ?? entry.name);
    const failures = new Map();
    errors.set(key, failures);
    for (const [id, entries] of groups) {
      try {
        await context.addSessionFromSpec({ [key]: entries }, { readAsset });
      } catch (error) {
        failures.set(id, error);
      }
    }
  }
  return errors;
}

export class NoteSession {
  constructor({ webgl, readAsset, sources = [] } = {}) {
    this.context = new Context({ idPrefix: "dbslice" + nextNote++, webgl });
    this.views = new Set();
    this.pending = Promise.resolve();
    this.resources = sources.length ? declarations(sources) : null;
    this.readAsset = (url, signal) => {
      checkAttachment(url);
      if (!readAsset) {
        throw new Error("The host must supply a readAsset function.");
      }
      return readAsset(url, signal);
    };
  }

  matchesSources(sources) {
    const resources = sources.length ? declarations(sources) : null;
    return JSON.stringify(this.resources) === JSON.stringify(resources);
  }

  // A full note declares its resources once. A host receiving only individual
  // sections (including the trial) can still register them as sections arrive.
  async register(block, spec = block) {
    const trial = block.type === "Board" && block.data !== undefined;
    if (this.resources && !trial) {
      this.registration ??= registerResources(this.context, this.resources, this.readAsset);
      for (const [key, errors] of await this.registration) {
        for (const entry of block[key] ?? []) {
          const error = errors.get(entry.id ?? entry.name);
          if (error) {
            throw error;
          }
        }
      }
      return;
    }
    const { datasets = [], filters = [], dimensions = [] } = spec;
    if (datasets.length || filters.length || dimensions.length) {
      const resources = { datasets, filters, dimensions };
      const options = { readAsset: trial ? this.readTrialTable.bind(this) : this.readAsset };
      // Sections can arrive together. Let the first register its table before
      // the next checks for it, even if the previous block failed to load.
      const registration = this.pending.then(() =>
        this.context.addSessionFromSpec(resources, options)
      );
      this.pending = Promise.allSettled([registration]);
      return registration;
    }
    await this.pending;
  }

  async readTrialTable(url, signal) {
    const table = JSON.parse(await this.readAsset(url, signal));
    // In the original trial an empty list meant that only metadata was available.
    if (Array.isArray(table.series) && !table.series.length) {
      delete table.series;
    }
    return table;
  }

  mount(parent, block) {
    if (this.context.disposed) {
      throw new Error("The note has been closed.");
    }
    const view = new Section(parent, block);
    this.views.add(view);
    view.signal.addEventListener("abort", () => this.views.delete(view), { once: true });
    view.ready = view.open(this).catch(error => view.fail(error));
    return view;
  }

  dispose() {
    for (const view of this.views) {
      view.destroy();
    }
    this.context.dispose();
  }
}

function whenVisible(frame, signal) {
  signal.throwIfAborted();
  if (frame.isConnected && frame.clientWidth) {
    return;
  }
  return new Promise(resolve => {
    const win = frame.ownerDocument.defaultView;
    const observer = new win.ResizeObserver(() => {
      if (frame.isConnected && frame.clientWidth) {
        finish();
      }
    });
    function finish() {
      observer.disconnect();
      signal.removeEventListener("abort", finish);
      resolve();
    }
    observer.observe(frame);
    signal.addEventListener("abort", finish);
  });
}

class Section {
  constructor(parent, block) {
    this.block = block;
    this.controller = new AbortController();
    this.signal = this.controller.signal;
    this.element = parent.ownerDocument.createElement("div");
    parent.append(this.element);
  }

  createPanel() {
    const { element, block } = this;
    const doc = element.ownerDocument;
    element.className = "dbslice-board";
    element.dataset.boardId = block.id;
    if (block.type !== "Board") {
      element.classList.add("dbslice-figure");
      element.dataset.figureId = block.id;
    }
    element.setAttribute("role", "figure");
    element.setAttribute("aria-label", block.layout?.title || block.id);
    const style = doc.createElement("style");
    style.textContent = boardStyle;
    const controls = doc.createElement("div");
    controls.className = "dbslice-board-controls";
    const frame = doc.createElement("div");
    frame.className = "dbslice-board-frame";
    const target = doc.createElement("div");
    frame.append(target);
    element.append(style, controls, frame);
    return { frame, target, controls };
  }

  async open(note) {
    const { block, signal } = this;
    if (block.type === "Context") {
      this.element.hidden = true;
      await note.register(block);
      return;
    }

    const legacy = block.type !== "Board";
    const spec = asBoard(block);
    const { frame, target, controls } = this.createPanel();
    await whenVisible(frame, signal);
    signal.throwIfAborted();
    if (!legacy) {
      await note.register(block, spec);
    }
    signal.throwIfAborted();
    const { datasets, filters, dimensions, ...boardSpec } = spec;
    const board = await note.context.addBoardFromSpec(boardSpec, {
      embedded: true,
      readAsset: note.readAsset,
      signal,
    });
    if (signal.aborted) {
      board.remove();
      return;
    }
    this.board = board;

    // The section may have moved to a hidden tab during an attachment read.
    await whenVisible(frame, signal);
    signal.throwIfAborted();
    board.make(target);
    const components = board.boxes.map(box => box.component);
    await Promise.all(components.map(plot => plot.update()));
    signal.throwIfAborted();
    for (const plot of components) {
      if (plot.fetchError) {
        throw plot.fetchError;
      }
      if (plot.resetView) {
        frame.classList.add("dbslice-model");
      }
    }
    if (components.some(plot => plot.renderer?.domElement)) {
      this.watchCanvas(frame, note.context.webgl);
    }
    const plots = legacy ? spec.plots : block.plots;
    this.restore = boardControls(controls, board, plots, signal);
  }

  watchCanvas(frame, webgl) {
    const canvas = webgl.existingRenderer.domElement;
    const alert = frame.ownerDocument.createElement("p");
    alert.setAttribute("role", "alert");
    alert.textContent = "The WebGL context was lost. Waiting for it to be restored.";
    const { signal } = this;
    canvas.addEventListener("webglcontextlost", () => frame.before(alert), { signal });
    canvas.addEventListener("webglcontextrestored", () => {
      alert.remove();
      webgl.requestRender();
    }, { signal });
  }

  reset() {
    if (!this.signal.aborted) {
      this.restore?.();
    }
  }

  fail(error) {
    if (this.signal.aborted) {
      return;
    }
    this.board?.remove();
    const { element, block } = this;
    const message = element.ownerDocument.createElement("p");
    message.setAttribute("role", "alert");
    message.textContent = "Cannot draw dbslice figure. " + error.message;
    const original = element.ownerDocument.createElement("pre");
    original.textContent = JSON.stringify(block, null, 2);
    element.hidden = false;
    element.replaceChildren(message, original);
  }

  destroy() {
    this.controller.abort();
    this.board?.remove();
    this.element.remove();
  }
}
