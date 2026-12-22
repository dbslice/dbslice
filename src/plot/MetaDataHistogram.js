// Bin the current filter population and let the user select a continuous range.
//
// MetaDataHistogram reads the original extent for its axis and draws the filter's
// selection independently, so resizing a plot cannot change the selected items.

import * as d3 from "d3v7";
import { SvgPlotBase } from "./SvgPlotBase.js";

class MetaDataHistogram extends SvgPlotBase {
  static componentType = "MetaDataHistogram";

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 20, bottom: 30, left: 53 };
    options.layout.highlightItems ??= true;
    options.layout.xTickNumber ??= 5;
    super(options);
    this.dimId = null;
    this.dimension = null;
    this.brushing = false;
    this.xDomain = null;
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
  }

  updateContent() {
    const plotArea = this.plotAreaSel;
    const width = this.plotAreaWidth;
    const height = this.plotAreaHeight;

    const property = this.data?.property;
    const dimId = this.filter?.continuousProperties.indexOf(property);
    const dimension = this.filter?.continuousDims?.[dimId];
    if (dimension !== this.dimension) {
      this.dimension = dimension;
      this.dimId = dimId;
      this.xDomain = null;
      this.brushing = false;
    }
    const fullExtent = this.filter?.continuousExtents?.[property];
    if (!dimension || fullExtent?.[0] == null || width <= 0 || height <= 0) {
      plotArea.selectAll("*").remove();
      return;
    }

    // Count rows passing every filter, including this histogram's brush.
    const filteredItems = dimension.top(Infinity);

    // During a gesture, retain the domain used to convert pointer pixels to values.
    if (!this.xDomain || !this.brushing) {
      let bounds = fullExtent;
      if (this.xDomain && this.layout.reBin && filteredItems.length) {
        const selectedExtent = d3.extent(filteredItems, (item) => item[property]);
        if (selectedExtent[0] < selectedExtent[1]) {
          bounds = selectedExtent;
        }
      }

      // A constant property still needs a visible interval, including at zero.
      const [min, max] = bounds;
      const span = max - min || Math.abs(min) || 1;
      this.xDomain = [min - 0.05 * span, max + 0.05 * span];
    }

    const x = d3.scaleLinear().domain(this.xDomain).range([0, width]);
    const binItems = d3.bin()
      .value((item) => item[property])
      .domain(x.domain())
      .thresholds(x.ticks(20));
    const bins = binItems(filteredItems);

    // A [0, 0] domain would make every zero-count bar appear half full.
    const maxCount = d3.max(bins, (bin) => bin.length) || 1;
    const y = d3.scaleLinear().domain([0, maxCount]).range([height, 0]);

    this.drawAxes(x, y);

    let bars = plotArea.select(".gbars");
    if (bars.empty()) {
      bars = plotArea.append("g").attr("class", "gbars");
    }
    const gapPx = 1;
    bars.selectAll(".bar")
      .data(bins)
      .join("rect")
      .attr("class", "bar")
      .attr("x", (bin) => x(bin.x0) + gapPx)
      .attr("y", (bin) => y(bin.length))
      .attr("width", (bin) => Math.max(0, x(bin.x1) - x(bin.x0) - gapPx))
      .attr("height", (bin) => height - y(bin.length))
      .style("fill", this.layout.colour ?? "cornflowerblue");

    if (!this.brushing) {
      this.drawBrush(x);
    }
  }

  drawBrush(x) {
    const width = this.plotAreaWidth;
    const height = this.plotAreaHeight;
    const dimId = this.dimId;
    const brush = d3.brushX()
      .extent([[0, 0], [width, height]])
      .on("start brush end", (event) => {
        // D3 also fires these events for brush.move during setup and resize.
        if (!event.sourceEvent || this.removed) {
          return;
        }
        event.sourceEvent.stopPropagation();
        this.brushing = event.type !== "end";
        const valueRange = event.selection ? event.selection.map(x.invert) : [];
        this.filter.requestSetContinuousFilterRange.state = {
          dimId,
          range: valueRange,
          brushing: this.brushing,
        };
      });

    let group = this.plotAreaSel.select(".gbrush");
    if (group.empty()) {
      group = this.plotAreaSel.append("g").attr("class", "gbrush");
    }

    const valueRange = this.filter.continuousFilterSelectedRanges[dimId];
    const toPixel = x.copy().clamp(true);
    const pixelRange = valueRange?.length ? valueRange.map(toPixel) : null;
    group.call(brush).call(brush.move, pixelRange);
  }

  drawAxes(x, y) {
    const plotArea = this.plotAreaSel;
    const { margin, xTickNumber, xTickFormat, yTickNumber, yTickFormat } = this.layout;
    const xAxis = d3.axisBottom(x).ticks(xTickNumber);
    const yAxis = d3.axisLeft(y);
    if (xTickFormat !== undefined) {
      xAxis.tickFormat(d3.format(xTickFormat));
    }
    if (yTickNumber !== undefined) {
      yAxis.ticks(yTickNumber);
    }
    if (yTickFormat !== undefined) {
      yAxis.tickFormat(d3.format(yTickFormat));
    }

    let xAxisGroup = plotArea.select(".x-axis");
    if (xAxisGroup.empty()) {
      xAxisGroup = plotArea.append("g").attr("class", "x-axis");
      xAxisGroup.append("text")
        .attr("class", "x-axis-label")
        .attr("fill", "#000")
        .attr("text-anchor", "end");
    }
    xAxisGroup.attr("transform", `translate(0,${this.plotAreaHeight})`).call(xAxis);
    xAxisGroup.select(".x-axis-label")
      .attr("x", this.plotAreaWidth)
      .attr("y", margin.bottom - 2)
      .text(this.data.property);

    let yAxisGroup = plotArea.select(".y-axis");
    if (yAxisGroup.empty()) {
      yAxisGroup = plotArea.append("g").attr("class", "y-axis");
      yAxisGroup.append("text")
        .attr("class", "y-axis-label")
        .attr("fill", "#000")
        .attr("transform", "rotate(-90)")
        .attr("x", 0)
        .attr("y", -margin.left + 15)
        .attr("text-anchor", "end")
        .text("Number of Items");
    }
    yAxisGroup.call(yAxis);
  }

  highlightItems(ids = this.highlightedItemIds) {
    const highlighted = new Set(ids);
    this.plotAreaSel.selectAll(".bar")
      .style("stroke", "red")
      .style("stroke-width", (bin) => {
        const containsHighlight = bin.some((item) => highlighted.has(item.itemId));
        return containsHighlight ? "4px" : "0px";
      });
  }
}

export { MetaDataHistogram };
