// Route plot commands to the components owned by this box.
//
// Box exposes the current board-box children and dispatches item selections.

import { Box as BaseBox } from "board-box";
import * as d3 from "d3v7";
import { createFilterPlotBox } from "./composition/filterPlotRegistry.js";
import { createCommand } from "./services/createCommand.js";

class Box extends BaseBox {
  static fromSpec({ position, plots }, component) {
    const box = new Box({
      width: 300,
      height: 250,
      ...position,
      autoLayout: component.autoLayout,
      component,
    });
    box.specPosition = position;
    box.hasDeclaredChildren = plots !== undefined;
    return box;
  }

  constructor(options) {
    options ||= {};
    options.boxesSharedStateKeys = ["boxId", "itemId"];
    super(options);
    this._defaultComponentMargin = options.componentMargin == null;

    const fetchByItemIds = createCommand(this, this.fetchDataByItemIds);
    const fetchByFilter = createCommand(this, this.fetchDataByFilter);
    const addFilterPlot = createCommand(this, this.addFilterPlot);
    const removePlot = createCommand(this, this.removePlot);

    // board-box replaces the array on every mutation. Read it from the owner
    // so a plot holding onto state always sees the latest child descriptors.
    const owner = this;
    this.sharedState = {
      ...this.sharedState,
      state: {
        get boxes() {
          return owner.sharedState.boxes;
        },
      },
      services: { canSelectFilter: filter => this.canSelectFilter(filter) },
      events: {
        boxes: { update: this.sharedState.requestUpdateBoxes },
        data: { fetchByItemIds, fetchByFilter },
        plots: { addFilterPlot, removePlot },
      },
    };

    if (this.component) {
      this.locationForChildBoxes ??= "component-plot-area";
    }
  }

  get embedded() {
    return this.sharedStateByAncestorId?.[this.boardId]?.state?.embedded;
  }

  // A box discarded before make() has no DOM to release. Its provisional
  // ID may belong to an unrelated element in the host document.
  get ownerDocument() {
    return this._mounted ? super.ownerDocument : undefined;
  }

  setSize() {
    // Embedded boards size their own rows, including on a width change.
    if (this.embedded && this.parentBoxId === this.boardId) {
      return;
    }
    super.setSize();
  }

  make() {
    this._mounted = true;
    // Frame the plot or group as a unit. Keep the board-box 10px inset
    // inside the frame without adding a second gutter to nested plots.
    const framed = this.parentBoxId === this.boardId && this.component != null;
    if (this.embedded) {
      this.fixed = true;
      if (!framed && this._defaultComponentMargin) {
        this.componentMargin = { top: 0, right: 0, bottom: 0, left: 0 };
      }
    }
    super.make();
    const box = d3.select(this.ownerDocument.getElementById(this.id));
    if (framed) {
      box.classed("dbslice-plot-box", true).classed("dbslice-editable", !this.fixed);
    }
    // Only a click on the board background should open the plot group selector.
    box.on("click", (event) => {
      event.stopPropagation();
    });
  }

  fetchDataByItemIds({ itemIds }) {
    this.selectItems({ itemIds });
  }

  // Check every target of a group edit before changing the first binding.
  canSelectFilter(filter) {
    if (this.component?.itemSelection || this.component?.filter) {
      return this.component.canBindFilter(filter);
    }
    return this.boxes.every(child => child.canSelectFilter(filter));
  }

  fetchDataByFilter({ filterId }) {
    const filters = this.sharedStateByAncestorId?.context?.state?.filters ?? [];
    const filter = filters.find((entry) => entry.id === filterId);
    if (filter) {
      if (!this.canSelectFilter(filter)) {
        throw new TypeError(`Cannot bind all plots to filter "${filterId}".`);
      }
      this.selectItems({ filter });
    }
  }

  selectItems(selection) {
    if (this.component?.itemSelection) {
      this.component.itemSelection.select(selection);

      // A controlled group can retain viewers across filter changes. Update
      // the highlight source on its generated children after membership settles.
      if (selection.filter && this.component.ctrl) {
        for (const child of this.boxes) {
          if (child.persist === false) {
            const filterId = this.component.itemSelection.highlightFilterId;
            child.component.bindHighlight({ filterId });
          }
        }
      }
      return;
    }

    if (selection.filter && this.component?.filter) {
      this.component.bindFilter({ filterId: selection.filter.id });
      return;
    }

    // Static groups pass the selection to the plots placed inside them.
    for (const child of this.boxes) {
      child.selectItems(selection);
    }
  }

  addFilterPlot(data) {
    const box = createFilterPlotBox({
      BoxClass: this.constructor,
      resources: this.sharedStateByAncestorId?.context?.services,
      plotType: data.plotType,
      filterId: data.filterId,
      dataProperties: data.dataProperties,
    });
    if (!box) {
      return;
    }

    this.updateBoxes({ boxesToAdd: [box], boxesToRemove: [] });
  }

  removePlot(data) {
    const idToRemove = data.id;
    this.updateBoxes({ boxesToAdd: [], boxesToRemove: [idToRemove] });
  }

  customOnUpdateEnd() {
    const board = this.sharedStateByAncestorId?.[this.boardId];
    const render = board?.events?.webgl?.render;
    if (render) {
      render.state = true;
    }
  }
}

export { Box };
