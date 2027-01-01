// Coordinate the child plots and shared camera inside a scrollable box.
//
// PlotGroup changes only the viewers whose item IDs enter or leave the selection.

import { ItemSelection } from "./ItemSelection.js";
import { Plot } from "./Plot.js";
import { commonLayout, emptyState, margin, nonblank, selectionFields } from "./plotSchema.js";

export const type = "PlotGroup";
export const container = true;

export function viewerGroupSpec({ viewer, filterId, layout, controls }) {
  const ctrl = { ...viewer, layout: { title: "${itemId}" } };
  const group = { type, data: { filterId }, layout, ctrl };
  if (controls) {
    // A static child keeps the controls available even when no cases match.
    group.plots = [controls];
    ctrl.position = { width: 166, height: 202 };
    ctrl.layout.margin = { top: 4, right: 0, bottom: 0, left: 0 };
  }
  return group;
}

export const schema = {
  data: {
    type: "object",
    additionalProperties: false,
    properties: selectionFields,
    dependentRequired: { followFilterId: ["itemIds"] },
  },
  layout: {
    type: "object",
    additionalProperties: false,
    properties: { ...commonLayout, margin, filterId: nonblank },
  },
  state: emptyState,
};

export function prepareInputs(inputs, resources, template) {
  const { data = {}, plots = [], ctrl } = inputs;
  const follows = data.filterId !== undefined;
  const pinned = data.itemIds !== undefined;
  if (ctrl && follows === pinned) {
    throw new TypeError("A controller needs one of data.filterId or data.itemIds on the group.");
  }
  if (!ctrl && (follows || pinned)) {
    throw new TypeError("A group needs a ctrl template to select cases.");
  }
  const needsDataset = pinned && ctrl?.data.sourceId != null;
  if (needsDataset !== (data.datasetId != null)) {
    throw new TypeError("Only a group pinning cases for a named source needs data.datasetId.");
  }
  const placed = plots.filter(child => child.position?.x !== undefined);
  if (placed.length && (placed.length !== plots.length || ctrl)) {
    throw new TypeError("Cannot mix fixed positions with automatically arranged children.");
  }
  if (!resources) {
    return inputs;
  }
  const prepared = { ...inputs, autoLayout: !placed.length };
  if (ctrl) {
    prepared.controller = prepareController(ctrl, data, resources, template);
  }
  return prepared;
}

// The template definition prepares one source. Each child supplies its own
// item ID, subscriptions, cancellation and record of the last successful read.
function prepareController(ctrl, data, resources, template) {
  const { readAsset } = resources;
  if (!readAsset) {
    throw new TypeError(`A host readAsset function is required for ${ctrl.type}.`);
  }
  const binding = {
    ...data,
    getItemIdsFromFilter: data.filterId != null,
    autoFetchOnFilterChange: true,
  };

  if (ctrl.data.sourceId) {
    const templateInputs = { ...ctrl, data: { ...data, ...ctrl.data } };
    const { source } = template.prepareInputs(templateInputs, resources);
    binding.sourceId = source.id;
    return {
      binding,
      position: ctrl.position,
      source,
      inputs: () => ({ source }),
    };
  }

  // For a URL template, defer the read until the child supplies its cancellation signal.
  return {
    binding,
    position: ctrl.position,
    inputs(id) {
      const url = ctrl.data.url.replaceAll("${itemId}", () => encodeURIComponent(id));
      const resolve = signal => template.loadData({ url }, readAsset, signal);
      return { fetchData: { resolve } };
    },
  };
}

// Direct JavaScript and older board descriptions carry membership in fetchData.
function directController({ fetchData, layout }) {
  const {
    urlTemplate,
    itemIds,
    getItemIdsFromFilter,
    autoFetchOnFilterChange,
    ...request
  } = fetchData;
  return {
    binding: fetchData,
    position: layout,
    inputs(id) {
      const url = urlTemplate.replace("${itemId}", () => id);
      return { fetchData: { ...request, url } };
    },
  };
}

class PlotGroup extends Plot {
  static componentType = type;

  constructor(options = {}) {
    super(options);
    this.ctrl = options.ctrl || null;
    this.autoLayout = options.autoLayout;
    this.controller = options.controller ?? (this.ctrl && directController(this.ctrl));
    // The controller holds the source. Only the generated children read its files.
    this.updateDuringBrushing ??= this.controller?.source?.updateDuringBrushing ?? false;
  }

  canBindFilter(filter) {
    const dataset = this.controller?.source?.dataset;
    return !dataset || filter.datasetId === dataset.id;
  }

  toSpec() {
    const spec = super.toSpec();
    if (!this.itemSelection?.selectionChanged) {
      return spec;
    }
    this.itemSelection.updateSpec(spec);
    const { highlightFilterId } = this.itemSelection;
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
      this.itemSelection = new ItemSelection(this, this.controller.binding, () => {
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
    if (this.removed || !this.acceptsBrushState(data)) {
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
      const inputs = this.controller.inputs(itemId);
      if (this.controller.source) {
        layout.updateDuringBrushing ??= this.updateDuringBrushing;
      }
      return this.boardServices.createItemBox(
        this.ctrl.type,
        { itemId, layout, ...inputs },
        this.controller.position
      );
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
