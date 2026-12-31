// Connect the board's categorical filter to a horizontal bar chart.
//
// Component owns a Crossfilter group and translates between highlighted
// item IDs and the categories containing those items.

import { BarChartRenderer as Renderer } from "../renderers/BarChartRenderer.js";
import { axisMargins } from "../renderers/svgAxes.js";
import { SvgPlotBase } from "./SvgPlotBase.js";
import {
  barLayout, category, metadataData, property, validateFormats, validateRows,
} from "./plotSchema.js";

export const type = "MetaDataBarChart";
export const surface = "svg";

export const schema = {
  data: metadataData({ property }),
  layout: barLayout,
  state: {
    type: "object",
    additionalProperties: false,
    properties: { selectedKeys: { type: "array", items: category, uniqueItems: true } },
  },
};

export function validate({ data, layout, state }) {
  validateFormats(layout);
  validateRows(data.items, [], data.property);
  if (data.items && state.selectedKeys?.length) {
    const keys = new Set(data.items.map(row => row[data.property]));
    for (const [i, key] of state.selectedKeys.entries()) {
      if (!keys.has(key)) {
        throw new TypeError(`Unknown category at state.selectedKeys[${i}].`);
      }
    }
  }
}

export { Renderer };

export class Component extends SvgPlotBase {
  static componentType = type;

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin = axisMargins({ left: 24, ...options.layout.margin });
    options.layout.highlightItems ??= true;
    super(options);
    this.groupDimension = null;
    this.group = null;
    this.barRenderer = null;
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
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

    if (!this.group) {
      this.groupDimension = dimension;
      this.group = dimension.group();
      this.barRenderer = new Renderer({
        element: this.plotAreaSel.node(),
        onSelect: (value) => {
          filter.requestSetCategoricalFilter.state = { dimId, value, brushing: false };
        },
      });
    }

    // The group ignores its own constraint. A click changes opacity while counts
    // continue to reflect every other dimension's selection.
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
    this.group?.dispose();
    this.group = null;
    this.groupDimension = null;
  }

  remove() {
    this.releaseGroup();
    super.remove();
  }
}
