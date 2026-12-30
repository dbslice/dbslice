// Connect board profiles, shared dimensions and linked highlights to SVG lines.
//
// LineSeries keeps the selection and cut bindings alive through empty results.
// LineSeriesRenderer draws the current profiles and reports local gestures.

import { LineSeriesRenderer } from "../renderers/LineSeriesRenderer.js";
import { axisMargins } from "../renderers/svgAxes.js";
import { bindLineCuts } from "./bindLineCuts.js";
import { initLineSelection } from "./ItemSelection.js";
import { SvgPlotBase } from "./SvgPlotBase.js";

export class LineSeries extends SvgPlotBase {
  static componentType = "LineSeries";

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin = axisMargins(options.layout.margin);
    options.layout.highlightItems ??= true;
    super(options);
    this.lineRenderer = null;
    this.cuts = [];
    this.xScale = null;
    this.yScale = null;
  }

  initBindings() {
    super.initBindings();
    initLineSelection(this);
  }

  updateContent() {
    if (!this.lineRenderer) {
      const element = this.plotAreaSel.node();
      this.lineRenderer = new LineSeriesRenderer({
        element,
        tooltip: element.parentElement.querySelector(".tool-tip"),
        onHighlight: (ids) => this.publishHighlight(ids),
        onCut: ({ dimensionName, value, brushing }) => {
          const cut = this.cuts.find((entry) => entry.dimensionName === dimensionName);
          if (!cut) {
            return;
          }
          cut.value = value;
          cut.brushing = brushing;
          const setDimension = this.contextEvents.dimensions?.set;
          if (setDimension) {
            setDimension.state = { name: dimensionName, dimensionState: { value, brushing } };
          }
        },
      });
    }

    const layout = this.layout;
    const property = layout.cSet ?? this.fetchData?.dataFilterConfig?.cProperty;
    const colourDomain = Array.isArray(property)
      ? property
      : this.highlightFilter?.categoricalUniqueValues[property];
    const renderer = this.lineRenderer;
    renderer.update({
      series: this.data?.series ?? [],
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      layout,
      colourDomain,
      cuts: this.boundCuts === layout.cuts ? this.cuts : [],
    });

    // Keep the board's scale references live when a gesture changes either domain.
    this.xScale = renderer.xScale;
    this.yScale = renderer.yScale;
    this.xDataRange = renderer.xDataRange;
    this.yDataRange = renderer.yDataRange;
    this.xRange = renderer.xRange;
    this.yRange = renderer.yRange;

    // Defaults use the unpadded sample bounds from the first non-empty render.
    if (renderer.root && this.boundCuts !== layout.cuts) {
      this.releaseBindings("dimensions:cuts");
      this.cuts = [];
      bindLineCuts(this, this.xDataRange, this.yDataRange);
      this.boundCuts = layout.cuts;
      renderer.setCuts(this.cuts);
    }
  }

  setCutLinePosition(dimensionName) {
    const cut = this.cuts.find((entry) => entry.dimensionName === dimensionName);
    if (cut) {
      this.lineRenderer?.setCut(cut);
    }
  }

  highlightItems(ids = this.highlightedItemIds) {
    this.lineRenderer?.highlightItems(ids);
  }

  remove() {
    this.lineRenderer?.destroy();
    this.lineRenderer = null;
    this.cuts = [];
    super.remove();
  }
}
