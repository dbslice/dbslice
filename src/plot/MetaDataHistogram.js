// Draw a histogram and link its brush to a board filter when mounted in a box.
//
// Renderer bins the supplied rows and reports inclusive ranges in data units.
// Component supplies the current selection and retains the original extent.

import * as d3 from "d3v7";
import { checkRange, range } from "../core/model/dataSchema.js";
import { captureMouseDrag } from "./rendering/captureMouseDrag.js";
import { drawAxes } from "./rendering/svgAxes.js";
import { axisLayout, colour, metadataData, opacity, property } from "./plotSchema.js";
import {
  canBindMetadata, metadataChartOptions, metadataSpec, prepareMetadata,
} from "./metadataInputs.js";
import { SvgPlotBase } from "./SvgPlotBase.js";

export const type = "MetaDataHistogram";
export const surface = "svg";
export const title = "Histogram";
export const fields = { property: "continuous" };

export const schema = {
  data: metadataData({ property: { ...property, title: "Property" } }),
  layout: {
    type: "object",
    additionalProperties: false,
    properties: { ...axisLayout, colour, fillOpacity: opacity, reBin: { type: "boolean" } },
  },
  state: {
    type: "object",
    additionalProperties: false,
    properties: { range },
  },
};

export function getTitle({ property }) {
  return property;
}

export function prepareInputs(inputs, resources) {
  checkRange(inputs.state?.range);
  return prepareMetadata(inputs, resources, fields);
}

export function filterSelection({ data, state }) {
  if (state?.range) {
    return { property: data.property, range: state.range };
  }
}

export class Renderer {
  constructor({ element, onBrush }) {
    this.root = d3.select(element).append("g").attr("class", "histogram");
    this.axes = this.root.append("g").attr("class", "axes");
    this.bars = this.root.append("g").attr("class", "gbars");
    this.highlights = new Set();
    this.brushing = false;

    if (onBrush) {
      this.brushArea = this.root.append("g").attr("class", "gbrush");
      this.brush = d3.brushX().on("start brush end", (event) => {
        // D3 also dispatches events when restoring the range after layout.
        const source = event.sourceEvent;
        if (!source) {
          return;
        }
        source.stopPropagation();
        if (event.type === "start" && source.type === "mousedown") {
          this.cancelDrag = captureMouseDrag(source, "brush");
        }
        this.brushing = event.type !== "end";
        if (!this.brushing) {
          this.cancelDrag = null;
        }
        const range = event.selection ? event.selection.map(this.brushScale.invert) : [];
        onBrush({ range, brushing: this.brushing });
      });
    }
  }

  update({ items, property, fullExtent, range = [], width, height, layout = {} }) {
    if (!this.root) {
      return;
    }
    if (width <= 0 || height <= 0 || fullExtent?.[0] == null) {
      this.root.attr("display", "none");
      return;
    }
    this.root.attr("display", null);

    // The first frame uses the original population. During a drag keep the
    // domain fixed even as the host supplies progressively smaller subsets.
    if (!this.brushing) {
      let bounds = fullExtent;
      if (this.property === property && layout.reBin && items.length) {
        const extent = d3.extent(items, (item) => item[property]);
        if (extent[0] < extent[1]) {
          bounds = extent;
        }
      }
      this.property = property;
      const [min, max] = bounds;
      // Constant values still need a visible interval, including at zero.
      const span = max - min || Math.abs(min) || 1;
      this.xDomain = [min - 0.05 * span, max + 0.05 * span];
    }

    const x = d3.scaleLinear().domain(this.xDomain).range([0, width]);
    // Tick labels and bin thresholds are independent. Keep the original rows
    // in each bin for linked highlighting, even when values coincide.
    const binItems = d3.bin()
      .value((item) => item[property])
      .domain(x.domain())
      .thresholds(x.ticks(20));
    const bins = binItems(items);
    const maxCount = d3.max(bins, (bin) => bin.length) || 1;
    const y = d3.scaleLinear().domain([0, maxCount]).range([height, 0]);
    drawAxes(this.axes, { x, y, xLabel: property, yLabel: "Count", layout, counts: true });

    const gapPx = 1;
    this.bars.selectAll(".bar")
      .data(bins)
      .join("rect")
      .attr("class", "bar")
      .attr("x", (bin) => x(bin.x0) + gapPx)
      .attr("y", (bin) => y(bin.length))
      .attr("width", (bin) => Math.max(0, x(bin.x1) - x(bin.x0) - gapPx))
      .attr("height", (bin) => height - y(bin.length))
      .style("fill", layout.colour ?? "#4682b4")
      .attr("fill-opacity", layout.fillOpacity ?? 0.7);
    if (this.highlights.size) {
      this.drawHighlights();
    }

    if (this.brush && !this.brushing) {
      this.brushScale = x;
      this.brush.extent([[0, 0], [width, height]]);
      const toPixel = x.copy().clamp(true);
      const pixelRange = range?.length ? range.map(toPixel) : null;
      this.brushArea.call(this.brush).call(this.brush.move, pixelRange);
      // select() would overwrite D3's drag target with the parent box's datum.
      this.brushArea.selectAll(".selection")
        .attr("fill", "#4682b4").attr("fill-opacity", 0.14).attr("stroke", "#326389");
      this.brushArea.selectAll(".handle").attr("fill", "#326389").attr("fill-opacity", 0.65);
    }
  }

  highlightItems(ids) {
    this.highlights = new Set(ids);
    this.drawHighlights();
  }

  drawHighlights() {
    this.bars?.selectAll(".bar")
      .style("stroke", "red")
      .style("stroke-width", (bin) => {
        const selected = bin.some((item) => this.highlights.has(item.itemId));
        return selected ? "4px" : "0px";
      });
  }

  destroy() {
    this.cancelDrag?.();
    this.cancelDrag = null;
    this.brush?.on("start brush end", null);
    this.brushArea?.on(".brush", null);
    this.root?.remove();
    this.root = null;
    this.brushArea = null;
    this.axes = null;
    this.bars = null;
    this.highlights.clear();
  }
}

export class Component extends SvgPlotBase {
  static componentType = type;
  static selectionKey = "range";

  constructor(options = {}) {
    super(metadataChartOptions(type, options, { highlightItems: true }));
    this.dimId = null;
    this.dimension = null;
    this.histogramRenderer = null;
    this.preview = null;
  }

  toSpec() {
    return metadataSpec(this, "range");
  }

  canBindFilter(filter) {
    return canBindMetadata(this, filter, fields);
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
    // Direct JavaScript construction can supply opening state without a session.
    const selection = filterSelection(this.spec);
    if (this.filter && selection &&
      this.filter.getSelection(selection.property, "range") === undefined) {
      const restore = this.filter.prepareState([selection]);
      restore();
    }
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
      this.histogramRenderer = new Renderer({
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
