// Share named datasets, filters and WebGL services between a context's boards.
//
// Context owns its boards and a default WebGLManager. A host that supplies
// the manager can share it across contexts and controls its lifetime.

import { Box, Context as BaseContext, Observable } from "board-box";
import { Board } from "./Board.js";
import { createBoxFromJson } from "./composition/createBoxFromJson.js";
import { loadSession } from "./composition/loadSession.js";
import { sessionSpec } from "./composition/saveSession.js";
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

  addBoard(boardOrOptions = {}) {
    this._assertActive();
    if (this.webgl.disposed) {
      throw new Error("The WebGL manager has been disposed.");
    }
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
    const id = super.addBoard(board);
    this.webgl.register(board);
    board._unregister = (mounted) => {
      this.boards.splice(this.boards.indexOf(board), 1);
      this.webgl.unregister(board, mounted);
    };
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

  getFilter(id) {
    return this.metaData.filters.find(filter => filter.id === id);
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
    const filter = this.getFilter(id);
    if (filter) {
      if (filter.datasetId !== datasetId) {
        throw new Error(`Filter "${id}" already belongs to dataset "${filter.datasetId}".`);
      }
      return filter;
    }
    return this.addFilter(dataset.createFilter(), id);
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

  createDimension(data) {
    this._assertActive();
    const dimensions = this.sharedState.state.dimensions;
    const existing = dimensions.find((entry) => entry.name === data.name);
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
    const dimensions = this.sharedState.state.dimensions;
    const dimension = dimensions.find((entry) => entry.name === data.name);
    if (dimension) {
      dimension.state = data.dimensionState;
    }
  }

  async addSessionFromSpec(input, options) {
    this._assertActive();
    return loadSession(this, input, options);
  }

  async addBoardFromSpec(input, options) {
    const board = typeof input === "string" ? JSON.parse(input) : input;
    const [created] = await this.addSessionFromSpec({ boards: [board] }, options);
    return created;
  }

  toSpec() {
    return sessionSpec(this);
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
