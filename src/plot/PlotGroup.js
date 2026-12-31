// Coordinate the child plots and shared camera inside a scrollable box.
//
// PlotGroup changes only the viewers whose item IDs enter or leave the selection.

import { ItemSelection } from "./ItemSelection.js";
import { Plot } from "./Plot.js";
import { createItemBox } from "../core/composition/createItemBox.js";
import { commonLayout, emptyState, itemId, margin, nonblank } from "./plotSchema.js";

export const type = "PlotGroup";
export const container = true;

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

export function prepareInputs(inputs, resources) {
  const { data = {}, plots = [], ctrl } = inputs;
  const follows = data.filterId !== undefined;
  const pinned = data.itemIds !== undefined;
  if (ctrl && follows === pinned) {
    throw new TypeError("A controller needs one of data.filterId or data.itemIds on the group.");
  }
  if (!ctrl && (follows || pinned)) {
    throw new TypeError("A group needs a ctrl template to select cases.");
  }
  const placed = plots.filter(child => child.position?.x !== undefined);
  if (placed.length && (placed.length !== plots.length || ctrl)) {
    throw new TypeError("Cannot mix fixed positions with automatically arranged children.");
  }
  return resources ? { ...inputs, autoLayout: !placed.length } : inputs;
}

// A controller supplies the membership source and a deferred request for each new child.
function prepareController(ctrl, data, assets) {
  if (ctrl.fetchData) {
    // Direct JavaScript and older board descriptions carry membership in fetchData.
    const { urlTemplate, itemIds, getItemIdsFromFilter, autoFetchOnFilterChange, ...request } =
      ctrl.fetchData;
    return {
      source: ctrl.fetchData,
      position: ctrl.layout,
      request: id => ({ ...request, url: urlTemplate.replace("${itemId}", () => id) }),
    };
  }
  const { filterId, itemIds } = data;
  return {
    source: {
      filterId,
      itemIds,
      getItemIdsFromFilter: filterId != null,
      autoFetchOnFilterChange: true,
    },
    position: ctrl.position,
    request(id) {
      const url = ctrl.data.url.replaceAll("${itemId}", () => encodeURIComponent(id));
      return { resolve: signal => assets.resolve({ type: ctrl.type, data: { url } }, signal) };
    },
  };
}

class PlotGroup extends Plot {
  static componentType = type;

  constructor(options = {}) {
    super(options);
    this.ctrl = options.ctrl || null;
    this.autoLayout = options.autoLayout;
    if (this.ctrl) {
      this.controller = prepareController(this.ctrl, this.data, options.sessionAssets);
    }
  }

  toSpec() {
    const spec = super.toSpec();
    if (!this.itemSelection?.selectionChanged) {
      return spec;
    }
    const { highlightFilterId, itemIds } = this.itemSelection;
    spec.data = this.filter ? { filterId: this.filter.id } : { itemIds: itemIds.slice() };
    // Pinning cases stops membership updates but keeps their highlight source.
    if (highlightFilterId != null &&
      (spec.layout?.filterId !== undefined || highlightFilterId !== spec.data.filterId)) {
      spec.layout = { ...spec.layout, filterId: highlightFilterId };
    }
    if (spec.ctrl.layout?.filterId && highlightFilterId !== undefined) {
      spec.ctrl.layout.filterId = highlightFilterId;
    }
    return spec;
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

    if (this.controller) {
      this.itemSelection = new ItemSelection(this, this.controller.source, () => {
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
      const layout = { ...this.ctrl.layout };
      if (highlightFilterId != null) {
        layout.filterId = highlightFilterId;
      }
      if (layout.title) {
        layout.title = layout.title.replaceAll("${itemId}", () => itemId);
      }
      const fetchData = this.controller.request(itemId);
      return createItemBox(this.ctrl.type, { itemId, layout, fetchData }, this.controller.position);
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
