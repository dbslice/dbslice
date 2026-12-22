// Bin the current filter population and let the user select a continuous range.
//
// MetaDataHistogram reads the original extent for its axis and draws the filter's
// selection independently, so resizing a plot cannot change the selected items.
import * as d3 from "d3v7";
import { SvgPlotBase } from "./SvgPlotBase.js";

class MetaDataHistogram extends SvgPlotBase {
  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 20, bottom: 30, left: 53 };
    options.layout.highlightItems ??= true;
    options.layout.xTickNumber ??= 5;
    super(options);
    this.componentType = options.componentType || "MetaDataHistogram";
    this.filter = null;
    this.dimId = null;
    this.brushing = false;
    this.xDomain = null;
  }

  initBindings() {
    const filterId = this.data.filterId;
    this.filter = this.contextState.filters.find((f) => f.id === filterId);
    if (!this.filter) {
      return;
    }

    this.subscribe(this.filter.itemIdsInFilter, this.handleFilterChange);
    if (this.layout.highlightItems && this.filter.highlightItemIds) {
      this.subscribe(this.filter.highlightItemIds, this.highlightItems);
    }
  }

  updateContent() {
    const plotArea = this.plotAreaSel;
    const width = this.plotAreaWidth;
    const height = this.plotAreaHeight;
    const property = this.data?.property;
    const dimId = this.filter?.continuousProperties.indexOf(property);
    if (dimId !== this.dimId) {
      this.dimId = dimId;
      this.xDomain = null;
      this.brushing = false;
    }
    const dim = this.filter?.continuousDims?.[this.dimId];
    const extent = this.filter?.continuousExtents?.[property];
    if (!dim || extent?.[0] == null || width <= 0 || height <= 0) {
      plotArea.selectAll("*").remove();
      return;
    }

    // Count the same population as the other plots, including this brush's filter.
    // During a gesture, retain the domain used to convert pointer pixels to values.
    const items = dim.top(Infinity);
    if (!this.xDomain || !this.brushing) {
      let bounds = extent;
      if (this.xDomain && this.layout.reBin && items.length) {
        const selected = d3.extent(items, (item) => item[property]);
        if (selected[0] < selected[1]) {
          bounds = selected;
        }
      }
      const [min, max] = bounds;
      const span = max - min || Math.abs(min) || 1;
      this.xDomain = [min - 0.05 * span, max + 0.05 * span];
    }

    const x = d3.scaleLinear().domain(this.xDomain).range([0, width]);
    const bins = d3.bin()
      .value((item) => item[property])
      .domain(x.domain())
      .thresholds(x.ticks(20))(items);
    // A [0, 0] domain would make every zero-count bar appear half full.
    const maxCount = d3.max(bins, (bin) => bin.length) || 1;
    const y = d3.scaleLinear().domain([0, maxCount]).range([height, 0]);

    this.drawAxes(x, y);

    let bars = plotArea.select(".gbars");
    if (bars.empty()) {
      bars = plotArea.append("g").attr("class", "gbars");
    }
    bars.selectAll(".bar")
      .data(bins)
      .join("rect")
      .attr("class", "bar")
      .attr("x", (bin) => x(bin.x0) + 1)
      .attr("y", (bin) => y(bin.length))
      .attr("width", (bin) => Math.max(0, x(bin.x1) - x(bin.x0) - 1))
      .attr("height", (bin) => height - y(bin.length))
      .style("fill", this.layout.colour ?? "cornflowerblue");

    if (!this.brushing) {
      this.drawBrush(x);
    }
    if (this.layout.highlightItems) {
      this.highlightItems();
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
        const range = event.selection ? event.selection.map(x.invert) : [];
        this.filter.requestSetContinuousFilterRange.state = {
          dimId,
          range,
          brushing: this.brushing,
        };
      });

    let group = this.plotAreaSel.select(".gbrush");
    if (group.empty()) {
      group = this.plotAreaSel.append("g").attr("class", "gbrush");
    }
    const range = this.filter.continuousFilterSelectedRanges[dimId];
    const toPixel = x.copy().clamp(true);
    const selection = range?.length ? range.map(toPixel) : null;
    group.call(brush).call(brush.move, selection);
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

    let gX = plotArea.select(".x-axis");
    if (gX.empty()) {
      gX = plotArea.append("g").attr("class", "x-axis");
      gX.append("text")
        .attr("class", "x-axis-label")
        .attr("fill", "#000")
        .attr("text-anchor", "end");
    }
    gX.attr("transform", `translate(0,${this.plotAreaHeight})`).call(xAxis);
    gX.select(".x-axis-label")
      .attr("x", this.plotAreaWidth)
      .attr("y", margin.bottom - 2)
      .text(this.data.property);

    let gY = plotArea.select(".y-axis");
    if (gY.empty()) {
      gY = plotArea.append("g").attr("class", "y-axis");
      gY.append("text")
        .attr("class", "y-axis-label")
        .attr("fill", "#000")
        .attr("transform", "rotate(-90)")
        .attr("x", 0)
        .attr("y", -margin.left + 15)
        .attr("text-anchor", "end")
        .text("Number of Items");
    }
    gY.call(yAxis);
  }

  highlightItems() {
    const ids = this.filter?.highlightItemIds?.state?.itemIds ?? [];
    const highlighted = new Set(ids);
    this.plotAreaSel.selectAll(".bar")
      .style("stroke", "red")
      .style("stroke-width", (bin) => {
        const containsHighlight = bin.some((item) => highlighted.has(item.itemId));
        return containsHighlight ? "4px" : "0px";
      });
  }

  handleFilterChange() {
    this.fetchDataNow = true;
    this.requestUpdate();
  }
}

export { MetaDataHistogram };
