// Compare each input property with one output across the current selection.
//
// MetaDataRankCorrBarChart computes sample rank correlations on the board.
// The renderer receives signed values ordered by increasing magnitude.

import { rankCorrelations } from "../filters/rankCorrelations.js";
import { BarChartRenderer } from "../renderers/BarChartRenderer.js";
import { axisMargins } from "../renderers/svgAxes.js";
import { SvgPlotBase } from "./SvgPlotBase.js";

export class MetaDataRankCorrBarChart extends SvgPlotBase {
  static componentType = "MetaDataRankCorrBarChart";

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

    this.barRenderer ??= new BarChartRenderer({ element: this.plotAreaSel.node() });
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
