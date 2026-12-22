// Coordinate the child plots and shared camera inside a scrollable box.
//
// PlotGroup changes only the viewers whose item IDs enter or leave the selection.

import { ItemSelection } from "./ItemSelection.js";
import { Plot } from './Plot.js';
import { Box } from '../core/Box.js';
import { getComponentFromType } from './getComponentFromType.js';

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
    const ctrl = this.ctrl;
    const fetchData = ctrl.fetchData;
    const needed = new Set(data.itemIds);
    const boxesToRemove = [];
    for (const box of this.boxState.boxes) {
      if (!needed.delete(box.itemId)) {
        boxesToRemove.push(box.boxId);
      }
    }
    if (!needed.size && !boxesToRemove.length) {
      return;
    }
    const boxesToAdd = [];
    const ComponentClass = getComponentFromType(ctrl.type);
    for (const itemId of needed) {
      const url = fetchData.urlTemplate.replace("${itemId}", itemId);
      const plotFetchData = { ...fetchData, url };
      delete plotFetchData.urlTemplate;
      delete plotFetchData.itemIds;
      delete plotFetchData.getItemIdsFromFilter;
      delete plotFetchData.autoFetchOnFilterChange;
      const plotLayout = { ...ctrl.layout };
      if (plotLayout.title) {
        plotLayout.title = plotLayout.title.replace("${itemId}", itemId);
      }
      const plot = new ComponentClass({ itemId, fetchData: plotFetchData, layout: plotLayout });
      const box = new Box({
        x: 0,
        y: 0,
        width: plotLayout.width,
        height: plotLayout.height,
        component: plot
      });
      boxesToAdd.push(box);
    }
    this.boxEvents.boxes.update.state = { boxesToRemove, boxesToAdd };
  }

  remove() {
    this.scrollArea?.on(".plotGroup", null);
    this.scrollArea = null;
    super.remove();
  }

}

export { PlotGroup };
