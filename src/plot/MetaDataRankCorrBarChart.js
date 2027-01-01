// Compare each input property with one output across the current selection.
//
// Component computes sample rank correlations on the board.
// The renderer receives signed values ordered by increasing magnitude.

import { rankCorrelations } from "../filters/rankCorrelations.js";
import { BarChartRenderer as Renderer } from "./rendering/BarChartRenderer.js";
import { SvgPlotBase } from "./SvgPlotBase.js";
import { barLayout, emptyState, metadataData, property } from "./plotSchema.js";
import {
  canBindMetadata, metadataChartOptions, metadataSpec, prepareMetadata,
} from "./metadataInputs.js";

export const type = "MetaDataRankCorrBarChart";
export const surface = "svg";
export const title = "Rank correlation";
export const fields = { inputProperties: "continuous", outputProperty: "continuous" };
export const distinctFields = true;

export const schema = {
  data: metadataData({
    inputProperties: {
      title: "Inputs",
      type: "array",
      minItems: 1,
      items: property,
      uniqueItems: true,
    },
    outputProperty: { ...property, title: "Output" },
  }),
  layout: barLayout,
  state: emptyState,
};

export function getTitle({ outputProperty }) {
  return `Correlation for ${outputProperty}`;
}

export function acceptsProperty(dataset, name) {
  const [min, max] = dataset.continuousExtents?.[name] ?? [];
  return min < max;
}

export function prepareInputs(inputs, resources) {
  const { inputProperties, outputProperty } = inputs.data;
  if (inputProperties.includes(outputProperty)) {
    throw new TypeError("Rank correlation requires distinct input and output properties.");
  }
  return prepareMetadata(inputs, resources, fields, (items, continuous) => {
    for (const name of continuous) {
      if (items.every(row => row[name] === items[0][name])) {
        throw new TypeError(`Rank correlation requires variation in ${name}.`);
      }
    }
  });
}

export { Renderer };

export class Component extends SvgPlotBase {
  static componentType = type;

  constructor(options = {}) {
    super(metadataChartOptions(type, options, { margin: { left: 24 } }));
    this.dimId = null;
    this.barRenderer = null;
  }

  toSpec() {
    return metadataSpec(this);
  }

  canBindFilter(filter) {
    return canBindMetadata(this, filter, fields);
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
  }

  updateContent() {
    const { inputProperties, outputProperty } = this.data ?? {};
    this.dimId = this.filter?.continuousProperties.indexOf(outputProperty);
    let rows;
    if (this.inlineFilter && this.filter === this.inlineFilter) {
      // Rank ties depend on row order. Keep the author's order for equal outputs
      // in an inline table, even though Crossfilter's top() can reverse them.
      const selected = new Set(this.filter.itemIdsInFilter.state.itemIds);
      rows = this.data.items.filter(row => selected.has(row.itemId));
      rows.sort((a, b) => b[outputProperty] - a[outputProperty]);
    } else {
      const dimension = this.filter?.continuousDims?.[this.dimId];
      rows = dimension?.top(Infinity);
    }

    // A sample rank correlation requires at least two selected observations.
    if (!inputProperties?.length || !rows || rows.length < 2) {
      this.barRenderer?.destroy();
      this.barRenderer = null;
      return;
    }

    const bars = rankCorrelations(rows, inputProperties, outputProperty);

    this.barRenderer ??= new Renderer({ element: this.plotAreaSel.node() });
    this.barRenderer.update({
      mode: "correlation",
      bars,
      colourDomain: inputProperties,
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      layout: this.layout,
    });
  }

  remove() {
    this.barRenderer?.destroy();
    this.barRenderer = null;
    super.remove();
  }
}
