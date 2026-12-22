// Compare two continuous properties for the items in the current filter.
//
// MetaDataScatter keeps the SVG points and optional joining lines aligned during zoom.

import * as d3 from "d3v7";
import { SvgPlotBase } from "./SvgPlotBase.js";

class MetaDataScatter extends SvgPlotBase {
  static componentType = "MetaDataScatter";

  constructor(options = {}) {
    options.layout = options.layout || {};
    options.layout.margin = options.layout.margin || { top: 5, right: 20, bottom: 30, left: 53 };
    options.layout.highlightItems = options.layout.highlightItems ?? true;
    options.layout.xTickNumber = options.layout.xTickNumber || 5;
    options.layout.yTickNumber = options.layout.yTickNumber || 5;
    super(options);

    this.zoom = d3.zoom().scaleExtent([0.01, Infinity]);
    this.dimId = null;
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
  }

  updateContent() {
    const plotArea = this.plotAreaSel;
    const layout = this.layout;
    const margin = layout.margin;
    const width = this.plotAreaWidth;
    const height = this.plotAreaHeight;

    const { xProperty, yProperty, cProperty } = this.data ?? {};
    this.dimId = this.filter?.continuousProperties.indexOf(xProperty);
    const xDimension = this.filter?.continuousDims[this.dimId];
    const selectedRows = xDimension?.top(Infinity);
    if (width <= 0 || height <= 0 || !selectedRows?.length || !xProperty || !yProperty) {
      this.releaseZoom();
      plotArea.selectAll("*").remove();
      d3.select(`#${this.id}`).select(".tool-tip").style("opacity", 0);
      return;
    }

    // Explicit axis ranges take precedence. Otherwise pad the selected extent
    // by 10% on each side, or use the full dataset extent with the same padding.
    const paddedRange = (property) => {
      let min;
      let max;
      if (layout.noAxesAutoScale) {
        const fullExtent = this.filter.continuousExtents[property];
        min = fullExtent[0];
        max = fullExtent[1];
      } else {
        min = d3.min(selectedRows, (row) => row[property]);
        max = d3.max(selectedRows, (row) => row[property]);
      }

      const span = max - min;
      return [min - 0.1 * span, max + 0.1 * span];
    };
    const xRange = layout.xRange || paddedRange(xProperty);
    const yRange = layout.yRange || paddedRange(yProperty);

    // Map property values to SVG pixels. The base scales retain the original
    // domains while zoom changes the scales used by the points, lines and axes.
    const xScale = d3.scaleLinear().range([0, width]).domain(xRange);
    const baseXScale = d3.scaleLinear().range([0, width]).domain(xRange);
    const yScale = d3.scaleLinear().range([height, 0]).domain(yRange);
    const baseYScale = d3.scaleLinear().range([height, 0]).domain(yRange);

    const colour = layout.colourMap === undefined
      ? d3.scaleOrdinal(d3.schemeTableau10)
      : d3.scaleOrdinal(layout.colourMap);
    colour.domain(this.filter.categoricalUniqueValues[cProperty] ?? []);
    const opacity = layout.opacity === undefined ? 1.0 : layout.opacity;

    const clipId = `${this.id}-clip`;
    const clipRect = plotArea.select(".clip-rect");
    if (clipRect.empty()) {
      plotArea
        .append("defs")
        .append("clipPath")
        .attr("id", clipId)
        .append("rect")
        .attr("class", "clip-rect")
        .attr("width", width)
        .attr("height", height);
    } else {
      clipRect.attr("width", width).attr("height", height);
    }

    const focus = plotArea.select(".focus");
    if (focus.empty()) {
      plotArea
        .append("circle")
        .attr("class", "focus")
        .attr("fill", "none")
        .attr("r", 1);
    }

    const points = plotArea.selectAll(".point").data(selectedRows);
    const markers = points
      .enter()
      .append("circle")
      .attr("class", "point")
      .attr("clip-path", `url(#${clipId})`)
      .merge(points)
      .attr("r", 5)
      .attr("cx", (row) => xScale(row[xProperty]))
      .attr("cy", (row) => yScale(row[yProperty]))
      .style("fill", (row) => colour(row[cProperty]))
      .style("opacity", opacity)
      .attr("item-id", (row) => row.itemId);

    points.exit().remove();

    const line = d3
      .line()
      .x((row) => xScale(row[xProperty]))
      .y((row) => yScale(row[yProperty]));

    if (layout.groupBy !== undefined) {
      const keys = layout.groupBy.map((property) => (row) => row[property]);
      const groups = d3.group(selectedRows, ...keys);
      const joiningLines = getLines(groups);
      const orderBy = layout.orderBy !== undefined ? layout.orderBy : xProperty;
      const sortedJoiningLines = joiningLines.map((rows) => d3.sort(rows, (row) => row[orderBy]));

      plotArea
        .selectAll(".joining-line")
        .data(sortedJoiningLines)
        .join("path")
        .attr("class", "joining-line")
        .attr("d", (rows) => line(rows))
        .style("stroke", "#848484")
        .style("fill", "none")
        .style("stroke-width", "2.5px")
        .attr("clip-path", `url(#${clipId})`)
        .lower();
    } else {
      plotArea.selectAll(".joining-line").remove();
    }

    const xAxis = d3.axisBottom(xScale);
    xAxis.ticks(layout.xTickNumber);
    if (layout.xTickFormat) {
      xAxis.tickFormat(d3.format(layout.xTickFormat));
    }

    const yAxis = d3.axisLeft(yScale);
    yAxis.ticks(layout.yTickNumber);
    if (layout.yTickFormat) {
      yAxis.tickFormat(d3.format(layout.yTickFormat));
    }

    let xAxisGroup = plotArea.select(".axis-x");
    if (xAxisGroup.empty()) {
      xAxisGroup = plotArea
        .append("g")
        .attr("transform", `translate(0,${height})`)
        .attr("class", "axis-x")
        .call(xAxis);
      xAxisGroup
        .append("text")
        .attr("class", "x-axis-text")
        .attr("fill", "#000")
        .attr("x", width)
        .attr("y", margin.bottom - 2)
        .attr("text-anchor", "end")
        .text(xProperty);
    } else {
      xAxisGroup.attr("transform", `translate(0,${height})`);
      xAxisGroup.call(xAxis);
      xAxisGroup.select(".x-axis-text").attr("x", width);
    }

    let yAxisGroup = plotArea.select(".axis-y");
    if (yAxisGroup.empty()) {
      yAxisGroup = plotArea
        .append("g")
        .attr("class", "axis-y")
        .call(yAxis);
      yAxisGroup
        .append("text")
        .attr("fill", "#000")
        .attr("transform", "rotate(-90)")
        .attr("x", 0)
        .attr("y", -margin.left + 15)
        .attr("text-anchor", "end")
        .text(yProperty);
    } else {
      yAxisGroup.call(yAxis);
    }

    const zoomed = (event) => {
      const transform = event.transform;
      xScale.domain(transform.rescaleX(baseXScale).domain());
      yScale.domain(transform.rescaleY(baseYScale).domain());
      xAxisGroup.call(xAxis);
      yAxisGroup.call(yAxis);

      plotArea
        .selectAll(".point")
        .attr("cx", (row) => xScale(row[xProperty]))
        .attr("cy", (row) => yScale(row[yProperty]));
      plotArea.selectAll(".joining-line").attr("d", (rows) => line(rows));
    };

    const tipOn = (event, row) => {
      plotArea.selectAll(".point").style("opacity", 0.2);
      const target = d3.select(event.target);
      target
        .style("opacity", 1.0)
        .attr("r", 7);

      let toolTipText;
      const xValue = layout.toolTipXFormat === undefined
        ? row[xProperty]
        : d3.format(layout.toolTipXFormat)(row[xProperty]);
      const yValue = layout.toolTipYFormat === undefined
        ? row[yProperty]
        : d3.format(layout.toolTipYFormat)(row[yProperty]);
      const valuesText = `${xProperty}=${xValue}, ${yProperty}=${yValue}`;

      if (layout.toolTipProperties === undefined) {
        toolTipText = `${row.label}: ${valuesText}`;
      } else {
        const propertyValues = layout.toolTipProperties.map((property) => row[property]);
        toolTipText = propertyValues.join("; ");
        toolTipText += `: ${valuesText}`;
      }

      const container = d3.select(`#${this.id}`);
      container
        .select(".tool-tip")
        .style("opacity", 1.0)
        .html(`<span>${toolTipText}</span>`)
        .style("left", target.attr("cx") + "px")
        .style("top", target.attr("cy") - 30 + "px");

      this.publishHighlight([row.itemId]);
    };

    const tipOff = (event) => {
      plotArea.selectAll(".point").style("opacity", opacity);
      d3.select(event.target).attr("r", 5);
      d3.select(`#${this.id}`).select(".tool-tip").style("opacity", 0.0);

      this.publishHighlight([]);
    };

    markers.on("mouseover", tipOn).on("mouseout", tipOff);

    // D3 dispatches the initial zoom synchronously, so both axes must already exist.
    this.zoomArea = plotArea;
    this.zoom.on("zoom", zoomed);
    plotArea.call(this.zoom).call(this.zoom.transform, d3.zoomIdentity);

    // Each grouping property adds a Map level. A line needs at least two rows
    // in the same leaf group.
    function getLines(map) {
      let lines = [];
      map.forEach((group) => {
        if (group instanceof Map) {
          lines = [...lines, ...getLines(group)];
        } else if (group.length > 1) {
          lines.push(group);
        }
      });
      return lines;
    }
  }

  releaseZoom() {
    this.zoom.on("zoom", null);
    this.zoomArea?.on(".zoom", null);
    this.zoomArea = null;
  }

  remove() {
    this.releaseZoom();
    super.remove();
  }

  highlightItems(highlightItemIds = this.highlightedItemIds) {
    if (!this.filter || !this.data) {
      return;
    }

    const layout = this.layout;
    const plotArea = this.plotAreaSel;
    const opacity = layout.opacity === undefined ? 1.0 : layout.opacity;
    const cProperty = this.data.cProperty;
    const colour = layout.colourMap === undefined
      ? d3.scaleOrdinal(d3.schemeTableau10)
      : d3.scaleOrdinal(layout.colourMap);
    colour.domain(this.filter.categoricalUniqueValues[cProperty] ?? []);
    const points = plotArea.selectAll(".point");

    if (!highlightItemIds || highlightItemIds.length === 0) {
      points
        .style("opacity", opacity)
        .style("stroke-width", "0px")
        .style("fill", (row) => colour(row[cProperty]));
    } else {
      points
        .style("opacity", 0.2)
        .style("fill", "#d3d3d3")
        .style("stroke-width", "0px");
      highlightItemIds.forEach((itemId) => {
        points
          .filter((row) => row.itemId == itemId)
          .style("fill", (row) => colour(row[cProperty]))
          .style("opacity", opacity)
          .style("stroke", "red")
          .style("stroke-width", "2px")
          .raise();
      });
    }
  }
}

export { MetaDataScatter };
