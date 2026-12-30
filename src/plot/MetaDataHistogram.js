// Connect a board's current filter to a histogram.
//
// MetaDataHistogram supplies the selected rows and the original bounds. A brush
// changes one dimension and leaves all other constraints in place.

import { HistogramRenderer } from "../renderers/HistogramRenderer.js";
import { axisMargins } from "../renderers/svgAxes.js";
import { SvgPlotBase } from "./SvgPlotBase.js";

class MetaDataHistogram extends SvgPlotBase {
  static componentType = "MetaDataHistogram";

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin = axisMargins(options.layout.margin);
    options.layout.highlightItems ??= true;
    super(options);
    this.dimId = null;
    this.dimension = null;
    this.histogramRenderer = null;
    this.preview = null;
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
  }

  bindFilter(options) {
    const previous = this.filter;
    const filter = super.bindFilter(options);
    // A mouseup can arrive before the next scheduled draw.
    if (previous !== filter) {
      this.releaseDimension();
    }
    return filter;
  }

  updateContent() {
    const property = this.data?.property;
    const filter = this.filter;
    const dimId = filter?.continuousProperties.indexOf(property);
    const dimension = filter?.continuousDims?.[dimId];
    const fullExtent = filter?.continuousExtents?.[property];
    if (dimension !== this.dimension) {
      this.releaseDimension();
    }
    if (!dimension || fullExtent?.[0] == null) {
      return;
    }

    if (!this.histogramRenderer) {
      this.dimension = dimension;
      this.dimId = dimId;
      this.histogramRenderer = new HistogramRenderer({
        element: this.plotAreaSel.node(),
        onBrush: (event) => this.handleBrush(event),
      });
    }

    // Include this dimension's own constraint when counting the visible rows.
    this.histogramRenderer.update({
      items: dimension.top(Infinity),
      property,
      fullExtent,
      range: filter.continuousFilterSelectedRanges[dimId],
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      layout: this.layout,
    });
  }

  handleBrush({ range, brushing }) {
    const filter = this.filter;
    const dimId = this.dimId;
    if (brushing && !this.preview) {
      const committed = filter.continuousFilterSelectedRanges[dimId] ?? [];
      this.preview = { filter, dimId, range: committed.slice() };
    }
    if (!brushing) {
      this.preview = null;
    }
    filter.requestSetContinuousFilterRange.state = { dimId, range, brushing };
  }

  highlightItems(ids = this.highlightedItemIds) {
    this.histogramRenderer?.highlightItems(ids);
  }

  releaseDimension() {
    this.histogramRenderer?.destroy();
    this.histogramRenderer = null;
    this.dimension = null;
    this.dimId = null;

    // Roll back an interrupted preview on the original filter. Publish a
    // completed selection so linked views that ignore previews agree again.
    if (this.preview) {
      const { filter, dimId, range } = this.preview;
      this.preview = null;
      filter.requestSetContinuousFilterRange.state = { dimId, range, brushing: false };
    }
  }

  remove() {
    this.releaseDimension();
    super.remove();
  }
}

export { MetaDataHistogram };
