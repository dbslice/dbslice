// Route plot commands to the components owned by this box.
//
// Box exposes the current board-box children and dispatches item selections.

import { Box as BaseBox } from "board-box";
import * as d3 from "d3v7";
import { createFilterPlotBox } from "./composition/filterPlotRegistry.js";
import { createCommand } from "./services/createCommand.js";

class Box extends BaseBox {
  constructor(options) {
    options ||= {};
    options.boxesSharedStateKeys = ["boxId", "itemId"];
    super(options);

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
      services: {},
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

  make() {
    super.make();
    // Only a click on the board background should open the plot group selector.
    d3.select(`#${this.id}`).on("click", (event) => {
      event.stopPropagation();
    });
  }

  fetchDataByItemIds({ itemIds }) {
    this.selectItems({ itemIds });
  }

  fetchDataByFilter({ filterId }) {
    const filters = this.sharedStateByAncestorId?.context?.state?.filters ?? [];
    const filter = filters.find((entry) => entry.id === filterId);
    if (filter) {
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
            child.component.bindHighlight({ filterId: selection.filter.id });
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
