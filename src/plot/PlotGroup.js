// Coordinate the child plots and shared camera inside a scrollable box.
//
// PlotGroup changes only the viewers whose item IDs enter or leave the selection.

import { ItemSelection } from "./ItemSelection.js";
import { Plot } from "./Plot.js";
import { createItemBox } from "../core/composition/createItemBox.js";
import { commonLayout, emptyState, itemId, margin, nonblank } from "./plotSchema.js";

export const type = "PlotGroup";

export const schema = {
  data: {
    type: "object",
    additionalProperties: false,
    properties: {
      filterId: nonblank,
      itemIds: { type: "array", items: itemId, uniqueItems: true },
    },
  },
  layout: {
    type: "object",
    additionalProperties: false,
    properties: { ...commonLayout, margin, filterId: nonblank },
  },
  state: emptyState,
};

class PlotGroup extends Plot {
  static componentType = type;

  constructor(options = {}) {
    super(options);
    this.ctrl = options.ctrl || null;
    this.sessionAssets = options.sessionAssets;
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
    this.boxState.sharedCamera ??= { position: null, quaternion: null, zoom: null };

    let source = this.ctrl?.fetchData;
    if (this.ctrl && this.sessionAssets) {
      // A session declares membership once on the parent. The child only
      // describes how to display each selected case.
      const { filterId, itemIds } = this.data;
      source = {
        filterId,
        itemIds,
        getItemIdsFromFilter: filterId != null,
        autoFetchOnFilterChange: true,
      };
    }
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

    const itemIdsToAdd = new Set(data.itemIds);
    const boxesToRemove = [];
    for (const box of this.boxState.boxes) {
      // A hand-placed sibling belongs to the board even when the selection is empty.
      if (box.persist !== false) {
        continue;
      }

      // Keep one viewer per selected item. Unmatched IDs stay in selection order.
      const keepViewer = itemIdsToAdd.delete(box.itemId);
      if (!keepViewer) {
        boxesToRemove.push(box.boxId);
      }
    }

    if (itemIdsToAdd.size === 0 && boxesToRemove.length === 0) {
      return;
    }

    const highlightFilterId = this.itemSelection?.highlightFilterId;
    const boxesToAdd = Array.from(itemIdsToAdd, (itemId) => {
      return createItemBox(this.ctrl, itemId, highlightFilterId, this.sessionAssets);
    });
    this.boxEvents.boxes.update.state = { boxesToRemove, boxesToAdd };
  }

  remove() {
    this.scrollArea?.on(".plotGroup", null);
    this.scrollArea = null;
    super.remove();
  }
}

export { PlotGroup, PlotGroup as Component };
