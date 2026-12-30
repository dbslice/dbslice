// Connect the current filter population to an SVG scatter plot.
//
// MetaDataScatter supplies the dataset's bounds and categories to ScatterRenderer
// and links hovered item IDs to other views of this filter.

import { ScatterRenderer } from "../renderers/ScatterRenderer.js";
import { axisMargins } from "../renderers/svgAxes.js";
import { SvgPlotBase } from "./SvgPlotBase.js";

export class MetaDataScatter extends SvgPlotBase {
  static componentType = "MetaDataScatter";

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin = axisMargins(options.layout.margin);
    options.layout.highlightItems ??= true;
    super(options);
    this.dimId = null;
    this.scatterRenderer = null;
    this.boundFilter = null;
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
  }

  updateContent() {
    const { xProperty, yProperty, cProperty } = this.data ?? {};
    const filter = this.filter;
    this.dimId = filter?.continuousProperties.indexOf(xProperty);
    const dimension = filter?.continuousDims?.[this.dimId];

    if (this.boundFilter !== filter) {
      this.scatterRenderer?.destroy();
      this.scatterRenderer = null;
      this.boundFilter = filter;
    }
    if (!filter) {
      return;
    }

    if (!this.scatterRenderer) {
      const element = this.plotAreaSel.node();
      this.scatterRenderer = new ScatterRenderer({
        element,
        tooltip: element.parentElement.querySelector(".tool-tip"),
        onHighlight: (ids) => {
          if (filter === this.filter) {
            this.publishHighlight(ids);
          }
        },
      });
    }

    this.scatterRenderer.update({
      items: dimension?.top(Infinity) ?? [],
      xProperty,
      yProperty,
      cProperty,
      fullExtents: filter.continuousExtents,
      colourDomain: filter.categoricalUniqueValues[cProperty],
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      layout: this.layout,
    });
  }

  highlightItems(ids = this.highlightedItemIds) {
    this.scatterRenderer?.highlightItems(ids);
  }

  remove() {
    this.scatterRenderer?.destroy();
    this.scatterRenderer = null;
    this.boundFilter = null;
    super.remove();
  }
}
