// Share named datasets, filters and WebGL services between a context's boards.
//
// Context owns its boards and a default WebGLManager. A host that supplies
// the manager can share it across contexts and controls its lifetime.

import { Box, Context as BaseContext, Observable } from "board-box";
import { Board } from "./Board.js";
import { createBoxFromJson } from "./composition/createBoxFromJson.js";
import { createSessionBox } from "./composition/createSessionBox.js";
import { prepareSession } from "./composition/prepareSession.js";
import { sessionSpec } from "./composition/saveSession.js";
import { readSessionSpec } from "./composition/sessionSpec.js";
import { createCommand } from "./services/createCommand.js";
import { WebGLManager } from "./services/WebGLManager.js";

function checkId(id, kind) {
  if (typeof id !== "string" || !id.trim()) {
    throw new TypeError(`Expected a nonblank ${kind} ID.`);
  }
}

function register(entries, resource, id, kind) {
  checkId(id, kind);
  // Dataset.createFilter() copies its dataset ID. Renaming the dataset would
  // silently break existing bindings, including ones in another context.
  if (resource.id !== undefined && resource.id !== id) {
    throw new Error(`This ${kind} is already registered as "${resource.id}".`);
  }
  if (entries.includes(resource)) {
    return resource;
  }
  if (entries.some(entry => entry.id === id)) {
    throw new Error(`Duplicate ${kind} ID "${id}".`);
  }
  resource.id = id;
  entries.push(resource);
  return resource;
}

class Context extends BaseContext {
  constructor({ idPrefix = "", webgl } = {}) {
    super();
    if (typeof idPrefix !== "string" || /\s/.test(idPrefix)) {
      throw new TypeError("Expected an idPrefix without whitespace.");
    }
    this.idPrefix = idPrefix;
    this.webgl = webgl ?? new WebGLManager();
    this._ownsWebGL = webgl == null;
    this.disposed = false;
    this._lifetime = new AbortController();
    this.resizeCanvas = this.webgl.resize;

    this.metaData = { datasets: [], filters: [] };
    const createFilter = createCommand(this, this.createNewFilter);
    const createStore = createCommand(this, this.createDerivedDataStore);
    const save = createCommand(this, this.saveToDerivedData);
    const createDimension = createCommand(this, this.createDimension);
    const setDimension = createCommand(this, this.setDimension);

    const context = this;
    this.sharedState = {
      state: {
        datasets: this.metaData.datasets,
        filters: this.metaData.filters,
        derivedData: [],
        dimensions: [],
      },
      services: {
        getDataset: id => context.getDataset(id),
        getFilter: (id, datasetId) => context.getFilter(id, datasetId),
        getDimension: name => context.getDimension(name),
        addSelectedPlot: this._addSelectedPlot.bind(this),
        get existingRenderer() {
          return context.disposed ? null : context.webgl.existingRenderer;
        },
        get renderer() {
          context._assertActive();
          return context.webgl.renderer;
        },
      },
      events: {
        filters: { create: createFilter },
        derivedData: { createStore, save },
        dimensions: { create: createDimension, set: setDimension },
      },
    };
    this.maxDataset = 0;
    this.maxFilter = 0;
  }

  get getNewBoardId() {
    const id = super.getNewBoardId;
    return this.idPrefix ? `${this.idPrefix}-${id}` : id;
  }

  _assertActive() {
    if (this.disposed) {
      throw new Error("The context has been disposed.");
    }
  }

  _assertCanAddBoards() {
    this._assertActive();
    if (this.webgl.disposed) {
      throw new Error("The WebGL manager has been disposed.");
    }
  }

  _checkBoardId(id) {
    if (id !== undefined && this.boards.some(board => board.specId === id)) {
      throw new Error(`Duplicate board ID "${id}".`);
    }
  }

  addBoard(boardOrOptions = {}) {
    this._assertCanAddBoards();
    // Preserve the board-box return value for an existing board. Supplying
    // options instead constructs and returns the registered board.
    const supplied = boardOrOptions instanceof Board;
    const boxes = boardOrOptions.boxes ?? [];
    if (!Array.isArray(boxes) || boxes.some(box => !(box instanceof Box))) {
      throw new TypeError("Expected Box instances. Use addBoardFromJson for saved descriptions.");
    }
    const board = supplied ? boardOrOptions : new Board(boardOrOptions);
    if (board.removed || board.sharedStateByAncestorId.context) {
      throw new Error("A removed or registered board cannot be registered again.");
    }
    this._checkBoardId(board.specId);
    const id = super.addBoard(board);
    board._unregister = (mounted) => {
      this.boards.splice(this.boards.indexOf(board), 1);
      this.webgl.unregister(board, mounted);
    };
    try {
      this.webgl.register(board);
    } catch (error) {
      board.remove();
      throw error;
    }
    return supplied ? id : board;
  }

  removeBoard(boardOrId) {
    const board = this.boards.find((entry) => entry === boardOrId || entry.id === boardOrId);
    if (!board) {
      return false;
    }

    board.remove();
    return true;
  }

  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this._lifetime.abort();
    for (const board of [...this.boards]) {
      board.remove();
    }
    for (const group of Object.values(this.sharedState.events)) {
      for (const command of Object.values(group)) {
        command.observers.length = 0;
      }
    }
    const { datasets, filters, dimensions, derivedData } = this.sharedState.state;
    for (const entries of [datasets, filters, dimensions, derivedData]) {
      entries.length = 0;
    }
    if (this._ownsWebGL) {
      this.webgl.dispose();
    }
  }

  getDataset(id) {
    return this.metaData.datasets.find(dataset => dataset.id === id);
  }

  addDataset(dataset, id = dataset.id) {
    this._assertActive();
    if (id === undefined) {
      do {
        id = `dataset-${this.maxDataset++}`;
      } while (this.getDataset(id));
    }
    return register(this.metaData.datasets, dataset, id, "dataset");
  }

  getFilter(id, datasetId) {
    const filter = this.metaData.filters.find(entry => entry.id === id);
    if (filter && datasetId !== undefined && filter.datasetId !== datasetId) {
      throw new Error(`Filter "${id}" already belongs to dataset "${filter.datasetId}".`);
    }
    return filter;
  }

  addFilter(filter, id = filter.id) {
    this._assertActive();
    if (id === undefined) {
      do {
        id = `filter-${this.maxFilter++}`;
      } while (this.getFilter(id));
    }
    return register(this.metaData.filters, filter, id, "filter");
  }

  getOrCreateFilter(id, datasetId) {
    this._assertActive();
    checkId(id, "filter");
    const dataset = this.getDataset(datasetId);
    if (!dataset) {
      throw new Error(`Unknown dataset "${datasetId}".`);
    }
    return this.getFilter(id, datasetId) ?? this.addFilter(dataset.createFilter(), id);
  }

  createNewFilter({ datasetId }) {
    this._assertActive();
    const dataset = this.getDataset(datasetId);
    if (dataset) {
      return this.addFilter(dataset.createFilter());
    }
  }

  createDerivedDataStore(data) {
    this._assertActive();
    const store = {
      name: data.name,
      data: [],
      newData: new Observable({ flag: true, state: false }),
    };
    this.sharedState.state.derivedData.push(store);
  }

  saveToDerivedData(data) {
    this._assertActive();
    const matchesName = (entry) => entry.name === data.name;
    let store = this.sharedState.state.derivedData.find(matchesName);
    if (!store) {
      this.createDerivedDataStore({ name: data.name });
      store = this.sharedState.state.derivedData.find(matchesName);
    }

    // A new result for the same source item replaces its samples in place.
    // Notify readers only once the row and its newData flag are both ready.
    const itemId = data.itemId;
    const row = store.data.find((entry) => entry.itemId === itemId);
    if (row) {
      row.data = data.data;
      row.newData = true;
    } else {
      store.data.push({ itemId, data: data.data, newData: true });
    }
    store.newData.state = true;
  }

  getDimension(name) {
    return this.sharedState.state.dimensions.find(entry => entry.name === name);
  }

  createDimension(data) {
    this._assertActive();
    const dimensions = this.sharedState.state.dimensions;
    const existing = this.getDimension(data.name);
    if (existing) {
      // Keep the current value and brushing state unless given a value, including zero.
      if (data.value !== null && data.value !== undefined) {
        existing.state = { value: data.value, brushing: false };
      }
      return;
    }

    const dimension = new Observable({
      name: data.name,
      state: { value: data.value, brushing: false },
      flag: false,
    });
    dimensions.push(dimension);
  }

  setDimension(data) {
    this._assertActive();
    const dimension = this.getDimension(data.name);
    if (dimension) {
      dimension.state = data.dimensionState;
    }
  }

  async addSessionFromSpec(input, { readAsset, signal, embedded = false } = {}) {
    this._assertCanAddBoards();
    const lifetime = this._lifetime.signal;
    signal = signal ? AbortSignal.any([lifetime, signal]) : lifetime;
    signal.throwIfAborted();
    const lookups = this.sharedState.services;
    const session = readSessionSpec(input, lookups);
    for (const { id } of session.boards) {
      this._checkBoardId(id);
    }
    const additions = await prepareSession(session, lookups, { readAsset, signal, embedded });
    this._registerAdditions(additions, signal);
    return additions.boards;
  }

  _registerAdditions({ datasets, filters, dimensions, boards, restorations }, signal) {
    const state = this.sharedState.state;
    const lengths = new Map();
    try {
      // A concurrent load may have claimed an ID, even with the same
      // declaration. The new plots are bound to our particular instances.
      signal.throwIfAborted();
      this._assertCanAddBoards();
      for (const id of datasets.keys()) {
        if (this.getDataset(id)) {
          throw new Error(`Conflicting dataset "${id}" registered during loading.`);
        }
      }
      for (const id of filters.keys()) {
        if (this.getFilter(id)) {
          throw new Error(`Duplicate filter ID "${id}" registered during loading.`);
        }
      }
      // Attach the unmounted boards first. If a manager refuses a board
      // there are no new data registrations to undo.
      for (const board of boards) {
        this.addBoard(board);
      }
      // These registrations only append. Restore their lengths before
      // removing boards, since aborting a read can call back into the host.
      for (const entries of [state.datasets, state.filters, state.dimensions]) {
        lengths.set(entries, entries.length);
      }
      for (const dataset of datasets.values()) {
        this.addDataset(dataset);
      }
      for (const filter of filters.values()) {
        this.addFilter(filter);
      }
      for (const dimension of dimensions) {
        if (!state.dimensions.some(entry => entry.name === dimension.name)) {
          this.createDimension(dimension);
        }
      }
    } catch (error) {
      for (const [entries, length] of lengths) {
        entries.splice(length);
      }
      for (const board of boards) {
        board.remove();
      }
      throw error;
    }

    // Selection listeners can inspect the whole context or even close it.
    // No further registrations are allowed once notifications have begun.
    for (const restore of restorations) {
      restore(this._lifetime.signal);
    }
    this._lifetime.signal.throwIfAborted();
  }

  async addBoardFromSpec(input, options) {
    const board = typeof input === "string" ? JSON.parse(input) : input;
    const [created] = await this.addSessionFromSpec({ boards: [board] }, options);
    return created;
  }

  // Prepare privately. A cancelled read or failed mount must leave the
  // existing board, filters and controls unchanged.
  async _addSelectedPlot(board, declaration, signal) {
    const assets = board.sessionAssets;
    const lifetime = AbortSignal.any([assets.signal, signal]);
    const { boards, filters, dimensions } = readSessionSpec(declaration, this.sharedState.services);
    const [plot] = boards[0].plots;
    const [newFilter] = filters;
    const filter = newFilter && this.getDataset(newFilter.datasetId).createFilter();
    if (filter) {
      filter.id = newFilter.id;
    }
    const resources = {
      getDataset: id => this.getDataset(id),
      getFilter: id => id === filter?.id ? filter : this.getFilter(id),
      getDimension: name => dimensions.find(entry => entry.name === name) ?? this.getDimension(name),
      readAsset: assets.read,
      signal: lifetime,
    };
    const box = await createSessionBox(plot, resources);
    lifetime.throwIfAborted();
    for (const { name } of dimensions) {
      if (this.getDimension(name)) {
        throw new TypeError(`Control "${name}" already exists.`);
      }
    }
    const state = this.sharedState.state;
    const filterCount = state.filters.length;
    const dimensionCount = state.dimensions.length;
    try {
      if (filter) {
        this.addFilter(filter);
      }
      for (const dimension of dimensions) {
        this.createDimension(dimension);
      }
      board.insertPlot(box);
    } catch (error) {
      state.filters.splice(filterCount);
      state.dimensions.splice(dimensionCount);
      throw error;
    }
  }

  toSpec() {
    const { datasets, filters, dimensions } = this.sharedState.state;
    return sessionSpec({
      datasets, filters, boards: this.boards,
      dimensions: dimensions.filter(entry => Number.isFinite(entry.state.value))
        .map(({ name, state }) => ({ name, value: state.value })),
    });
  }

  addBoardFromJson(boardJson) {
    if (boardJson.plots || boardJson.boards) {
      throw new TypeError("Use addBoardFromSpec or addSessionFromSpec for plot declarations.");
    }
    // Resolve all declarations first. An unknown plot must not register a partial board.
    const boxes = (boardJson.boxes ?? []).map(createBoxFromJson);
    const board = this.addBoard({ ...boardJson.position, ...boardJson.options, boxes });
    board.showPlotGroupModalOnStart = false;
    return board;
  }
}

export { Context };
