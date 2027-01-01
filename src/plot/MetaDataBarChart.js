// Connect the board's categorical filter to a horizontal bar chart.
//
// Component keeps private counts or a shared Crossfilter group and translates
// between highlighted item IDs and the categories containing those items.

import { rollups } from "d3v7";
import { BarChartRenderer as Renderer } from "./rendering/BarChartRenderer.js";
import { selectedKeys } from "../core/model/dataSchema.js";
import { SvgPlotBase } from "./SvgPlotBase.js";
import { barLayout, metadataData, property } from "./plotSchema.js";
import {
  canBindMetadata, metadataChartOptions, metadataSpec, prepareMetadata,
} from "./metadataInputs.js";

export const type = "MetaDataBarChart";
export const surface = "svg";
export const title = "Bar chart";
export const fields = { property: "categorical" };

export const schema = {
  data: metadataData({ property: { ...property, title: "Property" } }),
  layout: barLayout,
  state: {
    type: "object",
    additionalProperties: false,
    properties: { selectedKeys },
  },
};

export function getTitle({ property }) {
  return property;
}

export function prepareInputs(inputs, resources) {
  const { property } = inputs.data;
  return prepareMetadata(inputs, resources, fields, items => {
    if (!inputs.state?.selectedKeys?.length) {
      return;
    }
    const keys = new Set(items.map(row => row[property]));
    for (const [i, key] of inputs.state.selectedKeys.entries()) {
      if (!keys.has(key)) {
        throw new TypeError(`Unknown category at state.selectedKeys[${i}].`);
      }
    }
  });
}

export function filterSelection({ data, state }) {
  if (state?.selectedKeys) {
    return { property: data.property, selectedKeys: state.selectedKeys };
  }
}

export { Renderer };

export class Component extends SvgPlotBase {
  static componentType = type;
  static selectionKey = "selectedKeys";

  constructor(options = {}) {
    super(metadataChartOptions(type, options, { margin: { left: 24 }, highlightItems: true }));
    this.groupDimension = null;
    this.group = null;
    this.inlineBars = null;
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
    const selection = filterSelection(this.spec);
    if (this.filter && selection &&
      this.filter.getSelection(selection.property, "selectedKeys") === undefined) {
      const restore = this.filter.prepareState([selection]);
      restore();
    }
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
      if (filter === this.inlineFilter && this.data.items) {
        // The only private constraint is this chart's own selection. Count once
        // by typed key because Crossfilter groups the number 7 with the string "7".
        const counts = rollups(this.data.items, rows => rows.length, row => row[property]);
        this.inlineBars = counts.map(([key, value]) => ({ key, value }));
      } else {
        this.group = dimension.group();
      }
      this.barRenderer = new Renderer({
        element: this.plotAreaSel.node(),
        onSelect: (value) => {
          filter.requestSetCategoricalFilter.state = { dimId, value, brushing: false };
        },
      });
    }

    // The counts ignore this control's own constraint. A click changes opacity while counts
    // continue to reflect every other dimension's selection.
    this.barRenderer.update({
      bars: this.inlineBars ?? this.group.all(),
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
    // Unlike the counts, linked highlights include this dimension's constraint.
    const highlighted = new Set(ids);
    const keys = new Set();
    if (highlighted.size) {
      for (const row of this.groupDimension.top(Infinity)) {
        if (highlighted.has(row.itemId)) {
          keys.add(row[this.data.property]);
        }
      }
    }
    this.barRenderer.highlightItems(keys);
  }

  releaseGroup() {
    this.barRenderer?.destroy();
    this.barRenderer = null;
    this.inlineBars = null;
    this.group?.dispose();
    this.group = null;
    this.groupDimension = null;
  }

  remove() {
    this.releaseGroup();
    super.remove();
  }
}
