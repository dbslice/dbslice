// Compare each input property with one output across the current selection.
//
// Component computes sample rank correlations on the board.
// The renderer receives signed values ordered by increasing magnitude.

import { rankCorrelations } from "../filters/rankCorrelations.js";
import { BarChartRenderer as Renderer } from "../renderers/BarChartRenderer.js";
import { axisMargins } from "../renderers/svgAxes.js";
import { SvgPlotBase } from "./SvgPlotBase.js";
import {
  barLayout, emptyState, metadataData, property, validateFormats, validateRows,
} from "./plotSchema.js";

export const type = "MetaDataRankCorrBarChart";
export const surface = "svg";

export const schema = {
  data: metadataData({
    inputProperties: { type: "array", minItems: 1, items: property, uniqueItems: true },
    outputProperty: property,
  }),
  layout: barLayout,
  state: emptyState,
};

export function validate({ data, layout }) {
  validateFormats(layout);
  const { inputProperties, outputProperty, items } = data;
  if (inputProperties.includes(outputProperty)) {
    throw new TypeError("Rank correlation requires distinct input and output properties.");
  }
  if (!items) {
    return;
  }
  const names = [...inputProperties, outputProperty];
  validateRows(items, names);
  for (const name of names) {
    if (items.every(row => row[name] === items[0][name])) {
      throw new TypeError(`Rank correlation requires variation in ${name}.`);
    }
  }
}

export { Renderer };

export class Component extends SvgPlotBase {
  static componentType = type;

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin = axisMargins({ left: 24, ...options.layout.margin });
    super(options);
    this.dimId = null;
    this.barRenderer = null;
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
  }

  updateContent() {
    const { inputProperties, outputProperty } = this.data ?? {};
    this.dimId = this.filter?.continuousProperties.indexOf(outputProperty);
    const dimension = this.filter?.continuousDims?.[this.dimId];
    const rows = dimension?.top(Infinity);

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
