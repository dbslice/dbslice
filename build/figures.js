import { validatePlot, GLTFViewer, MetaDataScatter, MetaDataRankCorrBarChart, MetaDataHistogram, MetaDataBarChart, LineSeries, checkSessionBlock, Context, filterSelections, WebGLManager } from './dbslice.js';

// Read the original single-figure format and adapt it to an embedded board.

const bars = ["title", "colour", "grid", "xLabel", "xTickNumber"];
const axes = [...bars, "yLabel", "yTickNumber"];
const curves = [...axes, "xRange", "yRange", "legend", "legendTitle", "legendFormat", "colourMap"];

// A version 1 note cannot supply shared filters, named sources or board options.
const formats = {
  MetaDataHistogram: {
    definition: MetaDataHistogram,
    data: ["property", "items"],
    layout: axes,
    state: ["range"],
  },
  MetaDataScatter: {
    definition: MetaDataScatter,
    data: ["xProperty", "yProperty", "cProperty", "items"],
    layout: curves,
  },
  MetaDataBarChart: {
    definition: MetaDataBarChart,
    data: ["property", "items"],
    layout: bars,
    state: ["selectedKeys"],
  },
  MetaDataRankCorrBarChart: {
    definition: MetaDataRankCorrBarChart,
    data: ["inputProperties", "outputProperty", "items"],
    layout: bars,
  },
  LineSeries: {
    definition: LineSeries,
    data: ["series"],
    layout: [...curves, "lineWidth"],
  },
  GLTFViewer: {
    definition: GLTFViewer,
    data: ["url", "itemId"],
    layout: ["title", "cameraDirection", "cameraUp"],
  },
};

function readFigure(text) {
  if (typeof text !== "string") {
    throw new TypeError("Expected figure JSON as text.");
  }
  return validateFigure(JSON.parse(text));
}

function validateFigure(figure) {
  fields(figure, "figure", ["version", "id", "type", "data", "layout", "state"]);
  const { version, id, type, data, layout = {}, state = {} } = figure;
  if (version !== 1) {
    throw new TypeError("Expected figure version 1.");
  }
  if (typeof id !== "string" || !id.trim()) {
    throw new TypeError("Expected a nonblank figure id.");
  }
  if (typeof type !== "string" || !type.trim()) {
    throw new TypeError("Unsupported figure type.");
  }
  if (!Object.hasOwn(formats, type)) {
    throw new TypeError(`Unsupported figure type ${JSON.stringify(type)}.`);
  }

  const format = formats[type];
  fields(data, "data", format.data);
  fields(layout, "layout", format.layout);
  fields(state, "state", format.state ?? []);
  validatePlot(format.definition, { data, layout, state });

  if (layout.legendFormat !== undefined && !/^\.[0-9]f$/.test(layout.legendFormat)) {
    throw new TypeError("Invalid value at layout.legendFormat.");
  }
  if (type === GLTFViewer.type) {
    const attachment = /^\.\/assets\/[a-zA-Z0-9][a-zA-Z0-9._ -]*\.[gG][lL][bB]$/;
    if (!attachment.test(data.url)) {
      throw new TypeError("Expected a local GLB path such as ./assets/model.glb at data.url.");
    }
  }

  // Board tables may carry extra metadata. A portable figure should include
  // only the columns the author intended to share.
  if (data.items) {
    let columns = ["itemId", data.property];
    if (type === MetaDataScatter.type) {
      columns = ["itemId", "label", data.xProperty, data.yProperty, data.cProperty];
    } else if (type === MetaDataRankCorrBarChart.type) {
      columns = ["itemId", ...data.inputProperties, data.outputProperty];
    }
    for (const [i, row] of data.items.entries()) {
      fields(row, `data.items[${i}]`, columns);
    }
  }
  return figure;
}

function fields(value, path, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`Expected an object at ${path}.`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`Expected a plain JSON object at ${path}.`);
  }
  for (const name of Reflect.ownKeys(value)) {
    if (typeof name !== "string" || !allowed.includes(name)) {
      throw new TypeError(`Unknown field ${path}.${String(name)}.`);
    }
    // validateFigure also accepts objects from application code. A getter
    // should never run in place of a measurement or a display option.
    const field = Object.getOwnPropertyDescriptor(value, name);
    if (!field.enumerable || field.value === undefined) {
      throw new TypeError(`Expected a JSON value at ${path}.${name}.`);
    }
  }
}

function figureBoard(definition) {
  const { id, version, ...plot } = definition;
  const board = { type: "Board", id, plots: [plot] };
  const { type, data, layout } = plot;
  if (type === GLTFViewer.type) {
    // The model fills the box without reserving space for axes.
    plot.layout = { ...layout, margin: { top: 0, right: 0, bottom: 0, left: 0 } };
  }
  if (type === MetaDataBarChart.type || type === MetaDataRankCorrBarChart.type) {
    let rowCount;
    if (type === MetaDataBarChart.type) {
      const keys = data.items.map(row => row[data.property]);
      rowCount = new Set(keys).size;
    } else {
      rowCount = data.inputProperties.length;
    }
    // Keep the version 1 row spacing inside the board's inset and axis margins.
    const barsHeight = Math.max(94, rowCount * 36);
    const verticalMargins = 2 * 10 + 26 + 40;
    const titleHeight = layout?.title ? 24 : 0;
    board.layout = { height: barsHeight + verticalMargins + titleHeight };
  }
  return board;
}

// Interpret dbslice fences and enumerate their local attachments.
const localFile = /^\.\/assets\/[a-z0-9][a-z0-9._ -]*\.(json|glb)$/i;

function checkAttachment(url) {
  if (typeof url !== "string" || !localFile.test(url)) {
    throw new TypeError("Expected a local dataset or model in ./assets/ (.json or .glb).");
  }
}

function assetPaths(block) {
  const paths = new Set();
  function add(url) {
    checkAttachment(url);
    paths.add(url);
  }
  function visit(plot) {
    if (plot.data?.url !== undefined) {
      add(plot.data.url);
    }
    const tiles = plot.data?.manifest?.tiles ?? plot.data?.tiles ?? [];
    for (const tile of tiles) {
      add(tile.url);
    }
    if (plot.ctrl) {
      visit(plot.ctrl);
    }
    plot.plots?.forEach(visit);
  }
  for (const dataset of block.datasets ?? []) {
    if (dataset.url !== undefined) {
      if (!/\.json$/i.test(dataset.url)) {
        throw new TypeError("Expected a local dataset in ./assets/ (.json).");
      }
      add(dataset.url);
    }
    for (const source of dataset.sources ?? []) {
      if (source.urlTemplate || source.derivedDataName) {
        throw new TypeError("Offline notes require explicit files or inline data.");
      }
      if (source.url) {
        add(source.url);
      }
    }
  }
  visit(block);
  return [...paths];
}

function readBlock(source) {
  const block = JSON.parse(source);
  if (block?.type !== "Board" && block?.type !== "Context") {
    return validateFigure(block);
  }
  checkSessionBlock(block.data === undefined ? block : trialBoard(block));
  assetPaths(block);
  return block;
}

/** Only the first valid occurrence of an authored ID can contribute resources. */
function* uniqueBlocks(sources) {
  const ids = new Set();
  for (const source of sources) {
    let block;
    try {
      block = readBlock(source);
    } catch {
      // The affected section displays the error and its original source.
      continue;
    }
    if (block.id !== undefined && ids.has(block.id)) {
      continue;
    }
    ids.add(block.id);
    yield block;
  }
}

function asBoard(block) {
  if (block.type !== "Board") {
    return figureBoard(block);
  }
  if (!block.data) {
    return block;
  }
  const board = trialBoard(block);
  for (const plot of board.plots) {
    delete plot.state;
  }
  return board;
}

// The trial attached a single table to a board. Its range was a button preset,
// so the new filter starts clear. Only an explicit filterId linked two boards.
function trialBoard(block) {
  const { data, id, version, plots, type, ...extra } = block;
  if (version !== 1 || !data || typeof data !== "object" || !Array.isArray(plots) ||
      !plots.length || Object.keys(extra).length ||
      Object.keys(data).some(key => !["url", "filterId"].includes(key))) {
    throw new TypeError("Expected a version 1 trial board with data and plots.");
  }
  checkAttachment(data.url);
  if (!/\.json$/i.test(data.url)) {
    throw new TypeError("Expected a local dataset in ./assets/ (.json).");
  }
  const model = plots.length === 1 && plots[0].type === "GLTFViewer";
  if (model) {
    const [plot] = plots;
    const margin = { top: 0, right: 0, bottom: 0, left: 0 };
    const layout = { ...plot.layout, margin };
    return { type, id, layout: { height: 440 }, plots: [{ ...plot, layout }] };
  }
  const datasetId = "trial:" + data.url;
  const filterId = data.filterId === undefined ? "trial-board:" + id : data.filterId;
  return {
    type,
    id,
    datasets: [{ id: datasetId, url: data.url }],
    filters: [{ id: filterId, datasetId }],
    layout: { columns: plots.length, height: plots.length > 1 ? 320 : 390 },
    plots: plots.map(({ type, data, layout, ...rest }) => {
      const plot = { ...rest, type, data: { ...data, filterId } };
      if (type === "MetaDataScatter") {
        plot.layout = { ...layout, noAxesAutoScale: true };
      } else if (type === "LineSeries") {
        plot.layout = { ...layout, panZoom: false };
      } else if (layout) {
        plot.layout = layout;
      }
      return plot;
    }),
  };
}

// Display note controls for actions supported by the mounted components.
//
// Keep the author's presets separate from the live filter. Restoring one
// control leaves any selections on other properties alone.

function append(parent, tag, text) {
  const node = parent.ownerDocument.createElement(tag);
  if (text) {
    node.textContent = text;
  }
  parent.append(node);
  return node;
}

function button(parent, label, action) {
  const node = append(parent, "button", label);
  node.type = "button";
  node.onclick = () => action();
  return node;
}

function selectionControls(controls, plot, state, signal) {
  const { filter, data } = plot;
  const key = plot.constructor.selectionKey;
  const property = data.property;
  const interval = key === "range";
  const saved = state?.[key] ?? [];
  const presets = new Map();
  function preset(label, values) {
    const change = filter.prepareState([{ property, [key]: values }], { replace: true });
    presets.set(button(controls, label, change), values);
    return change;
  }
  let reset = preset(interval ? "All cases" : "All categories", []);
  if (saved.length) {
    reset = preset(interval ? "Saved range" : "Saved categories", saved);
  }

  const details = append(controls, "details");
  const count = append(append(details, "summary"), "output");
  const ids = append(details, "div");
  ids.className = "figure-ids";
  const total = filter.allItemIds.length;
  function update({ itemIds }) {
    count.textContent = itemIds.length + " of " + total + " cases";
    const selected = new Set(itemIds);
    const ordered = filter.allItemIds.filter(id => selected.has(id));
    ids.textContent = ordered.length
      ? ordered.map(id => JSON.stringify(id)).join(", ")
      : "No matching cases";
    const active = filter.getSelection(property, key) ?? [];
    for (const [control, values] of presets) {
      const matches = values.length === active.length && values.every(value => active.includes(value));
      control.setAttribute("aria-pressed", matches);
    }
  }

  const selection = filter.itemIdsInFilter;
  update(selection.state);
  const token = selection.subscribe(update);
  signal.addEventListener("abort", () => selection.unsubscribeById(token), { once: true });
  return reset;
}

function boardControls(controls, board, plots, signal) {
  const actions = [];
  for (const [index, box] of board.boxes.entries()) {
    const plot = box.component;
    if (plot.constructor.selectionKey && plot.filter) {
      actions.push(selectionControls(controls, plot, plots[index].state, signal));
    }
    if (plot.resetZoom && plot.layout.panZoom !== false) {
      const reset = () => plot.resetZoom();
      button(controls, "Reset zoom", reset);
      actions.push(reset);
    }
    if (plot.resetView) {
      const reset = () => plot.resetView();
      button(controls, "Reset view", reset);
      actions.push(reset);
    }
  }
  return () => {
    for (const action of actions) {
      action();
    }
  };
}

// Shared note styling, scoped to the surrounding board in each host.

const boardStyle = `
.dbslice-board { margin-block: 1em; }
.dbslice-board .dbslice-plot-box {
  border-radius: 5px;
  box-shadow: inset 0 0 0 1px #ced8dc;
}
.dbslice-board-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
}
.dbslice-board-controls output {
  margin-left: auto;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.dbslice-board .dbslice-metadata-buttons {
  flex-wrap: wrap;
  align-content: start;
  gap: 4px;
  overflow-y: auto;
}
.dbslice-board .dbslice-category.highlighted { box-shadow: inset 0 0 0 2px #2457a6; }
.dbslice-board .dbslice-category:disabled { opacity: .45; cursor: default; }
.dbslice-board-controls button[aria-pressed=true],
.dbslice-board .dbslice-category[aria-pressed=true] {
  background: #e9f1f8;
  color: #224f71;
}
.dbslice-board-frame {
  position: relative;
  background: white;
  color: #172f36;
  border-radius: 5px;
  overflow: hidden;
}
.dbslice-board .plot-title { font-size: 15px; font-weight: 600; line-height: 1.25; }
.dbslice-board .tool-tip {
  position: absolute;
  pointer-events: none;
  width: max-content;
  max-width: 96%;
  padding: 6px 9px;
  font: 12px/1.4 system-ui, sans-serif;
  background: #172f36;
  color: white;
  border-radius: 4px;
}
.dbslice-board .dbslice-model { background: #e0e0e0; }
.dbslice-board .dbslice-model .plot-area { cursor: grab; }
.dbslice-board .dbslice-model .plot-area:active { cursor: grabbing; }
.dbslice-board-controls:empty { display: none; }
.dbslice-board-controls button,
.dbslice-board button.dbslice-category {
  padding: 4px 8px;
  font: 500 12px/1.35 system-ui, sans-serif;
  border-radius: 4px;
  color: var(--text-muted, #50606d);
  cursor: pointer;
  border: 1px solid #dce1e5;
  background: transparent;
  box-shadow: none;
  height: auto;
}
.dbslice-board-controls button:hover,
.dbslice-board .dbslice-category:enabled:hover { border-color: #8ca6ba; }
.dbslice-board-controls details { margin-left: auto; font-size: 13px; }
.dbslice-board-controls summary { cursor: pointer; }
.dbslice-board-controls .figure-ids {
  font: 12px/1.6 ui-monospace, monospace;
  overflow-wrap: anywhere;
  margin-top: 8px;
}
.dbslice-board pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.dbslice-board-frame { font: 14px/1.5 system-ui, sans-serif; color-scheme: light; }
`;

// Give each open Markdown view one Context, independent of section lifetimes.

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

class NoteSession {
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

// Public entry point for existing single-figure callers.

const windows = new WeakMap();

function mountFigure(parent, definition, { readAsset } = {}) {
  validateFigure(definition);
  const win = parent.ownerDocument.defaultView;
  let host = windows.get(win);
  if (!host) {
    host = { webgl: new WebGLManager({ window: win }), count: 0 };
    windows.set(win, host);
  }
  host.count++;
  const note = new NoteSession({ webgl: host.webgl, readAsset });
  const view = note.mount(parent, definition);
  return {
    element: view.element,
    ready: view.ready,
    reset: () => view.reset(),
    destroy() {
      if (note.context.disposed) {
        return;
      }
      note.dispose();
      if (--host.count === 0) {
        host.webgl.dispose();
        windows.delete(win);
      }
    },
  };
}

export { mountFigure, readFigure, validateFigure };
