// Share data, filters and one WebGL renderer among a set of boards.
//
// Context registers boards and keeps the renderer alive when a board is removed.

import { Context as BaseContext, Observable } from "board-box";
import * as d3 from "d3v7";
import * as THREE from "three";
import { Board } from "./Board.js";
import { createBoxFromJson } from "./composition/createBoxFromJson.js";
import { createCommand } from "./services/createCommand.js";

class Context extends BaseContext {
  constructor() {
    super();

    const canvas = d3.select("body").append("canvas")
      .attr("id", "dbslice-canvas")
      .style("position", "absolute")
      .style("top", "0")
      .style("left", "0")
      .style("width", "100%")
      .style("height", "100%")
      .style("z-index", "1")
      .style("pointer-events", "none");

    const renderer = new THREE.WebGLRenderer({
      canvas: canvas.node(),
      alpha: true,
      logarithmicDepthBuffer: true,
      stencil: true,
      antialias: true,
    });
    renderer.setScissorTest(true);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.resizeCanvas = () => {
      // Both sizes are in CSS pixels. A change of pixel ratio alone can still
      // require a different drawing buffer, even when the layout is unchanged.
      const { clientWidth, clientHeight } = renderer.domElement;
      const size = renderer.getSize(new THREE.Vector2());
      if (renderer.getPixelRatio() !== window.devicePixelRatio) {
        renderer.setPixelRatio(window.devicePixelRatio);
      } else if (size.width === clientWidth && size.height === clientHeight) {
        return;
      }

      // Keep the percentage CSS size. Three.js converts the buffer to device pixels.
      renderer.setSize(clientWidth, clientHeight, false);
      for (const board of this.boards) {
        board.sharedState.services.scheduler.markDirty();
      }
    };
    this.resizeCanvas();

    this.metaData = { datasets: [], filters: [] };
    const createFilter = createCommand(this, this.createNewFilter);
    const createStore = createCommand(this, this.createDerivedDataStore);
    const save = createCommand(this, this.saveToDerivedData);
    const createDimension = createCommand(this, this.createDimension);
    const setDimension = createCommand(this, this.setDimension);

    this.sharedState = {
      state: {
        datasets: this.metaData.datasets,
        filters: this.metaData.filters,
        derivedData: [],
        dimensions: [],
        showFilters: false,
      },
      services: { renderer },
      events: {
        filters: { create: createFilter },
        derivedData: { createStore, save },
        dimensions: { create: createDimension, set: setDimension },
      },
    };
    this.maxDataset = 0;
    this.maxFilter = 0;
  }

  addBoard(board) {
    if (board.removed) {
      throw new Error("A removed board cannot be registered again.");
    }

    const id = super.addBoard(board);
    if (this.boards.length === 1) {
      window.addEventListener("resize", this.resizeCanvas);
      this.resizeCanvas();
    }

    // Board.remove() can also be called directly. Either route must release
    // the last resize listener and redraw any boards sharing this canvas.
    board._unregister = (mounted) => {
      const index = this.boards.indexOf(board);
      if (index < 0) {
        return;
      }

      this.boards.splice(index, 1);
      if (!this.boards.length) {
        window.removeEventListener("resize", this.resizeCanvas);
      }
      if (!mounted) {
        return;
      }

      // Clear the whole canvas even if the last draw was clipped to one plot.
      const renderer = this.sharedState.services.renderer;
      const clipped = renderer.getScissorTest();
      renderer.setScissorTest(false);
      renderer.clear();
      renderer.setScissorTest(clipped);
      for (const sibling of this.boards) {
        sibling.sharedState.services.scheduler.markDirty();
      }
    };
    return id;
  }

  removeBoard(boardOrId) {
    const board = this.boards.find((entry) => entry === boardOrId || entry.id === boardOrId);
    if (!board) {
      return false;
    }

    board.remove();
    return true;
  }

  addDataset(dataset) {
    const id = `dataset-${this.maxDataset}`;
    this.maxDataset++;
    dataset.id = id;
    this.metaData.datasets.push(dataset);
  }

  addFilter(filter) {
    const id = `filter-${this.maxFilter}`;
    this.maxFilter++;
    filter.id = id;
    this.metaData.filters.push(filter);
  }

  createNewFilter(data) {
    const datasetId = data.datasetId;
    const datasets = this.sharedState.state.datasets;
    const dataset = datasets.find((entry) => entry.id === datasetId);
    if (!dataset) {
      return;
    }

    const filter = dataset.createFilter();
    this.addFilter(filter);
  }

  createDerivedDataStore(data) {
    const store = {
      name: data.name,
      data: [],
      newData: new Observable({ flag: true, state: false }),
    };
    this.sharedState.state.derivedData.push(store);
  }

  saveToDerivedData(data) {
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
    const dimensions = this.sharedState.state.dimensions;
    const dimension = dimensions.find((entry) => entry.name === data.name);
    if (dimension) {
      dimension.state = data.dimensionState;
    }
  }

  addBoardFromJson(boardJson) {
    // Resolve all declarations first. An unknown plot must not register a partial board.
    const boxes = (boardJson.boxes ?? []).map(createBoxFromJson);
    const board = new Board({ ...boardJson.position, ...boardJson.options });
    board.showPlotGroupModalOnStart = false;
    this.addBoard(board);

    for (const box of boxes) {
      board.addBox(box);
    }
    return board;
  }
}

export { Context };
