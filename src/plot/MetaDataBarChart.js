// Connect the board's categorical filter to a horizontal bar chart.
//
// Component keeps private counts or a shared Crossfilter group and translates
// between highlighted item IDs and the categories containing those items.

import { BarChartRenderer as Renderer } from "./rendering/BarChartRenderer.js";
import { SvgPlotBase } from "./SvgPlotBase.js";
import { barLayout, categoryState, metadataData, property } from "./plotSchema.js";
import {
  canBindMetadata, categoryGroup, categorySelection, highlightedCategories,
  metadataChartOptions, metadataSpec, prepareCategories, restoreCategories,
} from "./metadataInputs.js";

export const type = "MetaDataBarChart";
export const surface = "svg";
export const title = "Bar chart";
export const fields = { property: "categorical" };

export const schema = {
  data: metadataData({ property: { ...property, title: "Property" } }),
  layout: barLayout,
  state: categoryState,
};

export function getTitle({ property }) {
  return property;
}

export function prepareInputs(inputs, resources) {
  return prepareCategories(inputs, resources, fields);
}

export { Renderer, categorySelection as filterSelection };

export class Component extends SvgPlotBase {
  static componentType = type;
  static selectionKey = "selectedKeys";

  constructor(options = {}) {
    super(metadataChartOptions(type, options, { margin: { left: 24 }, highlightItems: true }));
    this.groupDimension = null;
    this.group = null;
    this.barRenderer = null;
  }

  toSpec() {
    return metadataSpec(this, "selectedKeys");
  }

  canBindFilter(filter) {
    return canBindMetadata(this, filter, fields);
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
    restoreCategories(this);
  }

  bindFilter(options) {
    const previous = this.filter;
    const filter = super.bindFilter(options);
    if (previous !== filter) {
      this.releaseGroup();
    }
    return filter;
  }

  updateContent() {
    const property = this.data?.property;
    const filter = this.filter;
    const dimId = filter?.categoricalProperties.indexOf(property);
    const dimension = filter?.categoricalDims?.[dimId];
    if (dimension !== this.groupDimension) {
      this.releaseGroup();
    }
    if (!dimension) {
      return;
    }

    if (!this.barRenderer) {
      this.groupDimension = dimension;
      this.group = categoryGroup(this, dimension);
      this.barRenderer = new Renderer({
        element: this.plotAreaSel.node(),
        onSelect: (value) => {
          filter.requestSetCategoricalFilter.state = { dimId, value, brushing: false };
        },
      });
    }

    this.barRenderer.update({
      bars: this.group.all(),
      selectedKeys: filter.categoricalFilterSelected[dimId],
      colourDomain: filter.categoricalUniqueValues[property],
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      layout: this.layout,
    });
  }

  highlightItems(ids = this.highlightedItemIds) {
    if (!this.groupDimension) {
      return;
    }
    const keys = highlightedCategories(this.groupDimension, this.data.property, ids);
    this.barRenderer.highlightItems(keys);
  }

  releaseGroup() {
    this.barRenderer?.destroy();
    this.barRenderer = null;
    this.group?.dispose?.();
    this.group = null;
    this.groupDimension = null;
  }

  remove() {
    this.releaseGroup();
    super.remove();
  }
}
