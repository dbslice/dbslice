// Coordinate the child plots and shared camera inside a scrollable box.
//
// PlotGroup changes only the viewers whose item IDs enter or leave the selection.

import { ItemSelection } from "./ItemSelection.js";
import { Plot } from './Plot.js';
import { createItemBox } from "../core/composition/createItemBox.js";

class PlotGroup extends Plot {

  constructor(options = {}) {
    super(options);
    this.ctrl = options.ctrl || null;
    this.componentType = options.componentType || "PlotGroup";
  }

  createPlotArea() {
    this.addPlotAreaDiv();
    const plotArea = this.plotAreaSel;
    plotArea
      .style("will-change", "transform")
      .style("overflow", "hidden")
      .style("overflow-y", "auto");
    this.scrollArea = plotArea.on("scroll.plotGroup", () => {
      this.boardServices.scheduler?.markDirty();
    });
  }

  initBindings() {
    super.initBindings();
    this.boxState.sharedCamera ??= { position: null, rotation: null, zoom: null };
    const source = this.ctrl?.fetchData;
    if (source) {
      this.itemSelection = new ItemSelection(this, source, () => {
        this.requestUpdate();
      });
    }
  }

  updateContent() {
    if (this.itemSelection) {
      this.refreshItemIds({ itemIds: this.itemSelection.itemIds });
    }
  }

  refreshItemIds(data) {
    if (data.brushing || this.removed) {
      return;
    }
    const needed = new Set(data.itemIds);
    const boxesToRemove = [];
    for (const box of this.boxState.boxes) {
      // A hand-placed sibling belongs to the board even when the selection is empty.
      if (box.persist !== false) {
        continue;
      }
      if (!needed.delete(box.itemId)) {
        boxesToRemove.push(box.boxId);
      }
    }
    if (!needed.size && !boxesToRemove.length) {
      return;
    }
    const highlightFilterId = this.itemSelection?.highlightFilterId;
    const boxesToAdd = Array.from(needed, (itemId) => {
      return createItemBox(this.ctrl, itemId, highlightFilterId);
    });
    this.boxEvents.boxes.update.state = { boxesToRemove, boxesToAdd };
  }

  remove() {
    this.scrollArea?.on(".plotGroup", null);
    this.scrollArea = null;
    super.remove();
  }

}

export { PlotGroup };
