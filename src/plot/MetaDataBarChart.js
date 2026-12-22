// Show category counts and publish selections to the dataset filter.
//
// MetaDataBarChart owns one Crossfilter group for the displayed property.

import * as d3 from "d3v7";
import { SvgPlotBase } from "./SvgPlotBase.js";

class MetaDataBarChart extends SvgPlotBase {
  static componentType = "MetaDataBarChart";

  constructor(options = {}) {
    options.layout = options.layout || {};
    options.layout.margin = options.layout.margin || { top: 5, right: 20, bottom: 30, left: 20 };
    options.layout.highlightItems = options.layout.highlightItems ?? true;
    super(options);
    this.groupDimension = null;
    this.group = null;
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

    const property = this.data?.property;
    const dimId = this.filter?.categoricalProperties.indexOf(property);
    const dimension = this.filter?.categoricalDims[dimId];
    if (dimension !== this.groupDimension) {
      // Two filters can use the same property index but own different Crossfilter groups.
      this.group?.dispose();
      this.groupDimension = dimension;
      this.group = dimension?.group();
      plotArea.selectAll("*").remove();
    }
    if (!this.group || width <= 0 || height <= 0) {
      plotArea.selectAll("*").remove();
      return;
    }

    // Crossfilter groups count rows passing the other dimensions' filters.
    // The selection on this dimension changes bar opacity and leaves those counts intact.
    let categoryCounts = this.group.all();
    const selectedKeys = this.filter.categoricalFilterSelected[dimId];
    if (layout.removeZeroBar) {
      categoryCounts = categoryCounts.filter((category) => category.value > 0);
    }

    // Avoid mapping zero to the middle of the axis when all counts are zero.
    const maxCount = d3.max(categoryCounts, (category) => category.value) || 1;
    const x = d3.scaleLinear().range([0, width]).domain([0, maxCount]);

    const y = d3
      .scaleBand()
      .range([0, height])
      .domain(categoryCounts.map((category) => category.key))
      .padding([0.2])
      .align([0.5]);

    let colour;
    if (layout.colourByProperty) {
      colour = d3.scaleOrdinal(layout.colourMap || d3.schemeTableau10);
    } else {
      colour = d3.scaleOrdinal([layout.colour || "cornflowerblue"]);
    }
    colour.domain(this.filter.categoricalUniqueValues[property]);

    const bars = plotArea.selectAll("rect").data(categoryCounts, (category) => category.key);
    const barsEnter = bars
      .enter()
      .append("rect")
      .on("click", (event, category) => {
        this.filter.requestSetCategoricalFilter.state = {
          dimId,
          value: category.key,
          brushing: false,
        };
      })
      .attr("height", y.bandwidth())
      .attr("y", (category) => y(category.key))
      .style("fill", (category) => colour(category.key))
      .style("cursor", "pointer");

    barsEnter.merge(bars)
      .attr("width", (category) => x(category.value))
      .attr("y", (category) => y(category.key))
      .attr("height", y.bandwidth())
      .attr("opacity", (category) => {
        if (!selectedKeys || selectedKeys.length === 0) {
          return 1;
        }
        return selectedKeys.indexOf(category.key) === -1 ? 0.2 : 1;
      });

    bars.exit().remove();

    const xAxis = d3.axisBottom(x);
    if (layout.xTickNumber !== undefined) {
      xAxis.ticks(layout.xTickNumber);
    }
    if (layout.xTickFormat !== undefined) {
      xAxis.tickFormat(d3.format(layout.xTickFormat));
    }

    const xAxisGroup = plotArea.select(".x-axis");
    if (xAxisGroup.empty()) {
      plotArea
        .append("g")
        .attr("transform", `translate(0, ${height})`)
        .attr("class", "x-axis")
        .call(xAxis)
        .append("text")
        .attr("class", "x-axis-text")
        .attr("fill", "#000")
        .attr("x", width)
        .attr("y", margin.bottom - 2)
        .attr("text-anchor", "end")
        .text("Number of Items");
    } else {
      xAxisGroup.attr("transform", `translate(0, ${height})`).call(xAxis);
      xAxisGroup.select(".x-axis-text").attr("x", width);
    }

    const yAxisGroup = plotArea.select(".y-axis");
    if (yAxisGroup.empty()) {
      plotArea.append("g").attr("class", "y-axis").call(d3.axisLeft(y).tickValues([]));
    } else {
      yAxisGroup.call(d3.axisLeft(y).tickValues([]));
    }

    const keyLabels = plotArea.selectAll(".key-label")
      .data(categoryCounts, (category) => category.key);
    keyLabels
      .enter()
      .append("text")
      .attr("class", "key-label")
      .attr("x", 0)
      .attr("y", (category) => y(category.key) + 0.5 * y.bandwidth())
      .attr("dx", 5)
      .attr("dy", ".35em")
      .attr("text-anchor", "start")
      .text((category) => category.key);

    keyLabels
      .attr("y", (category) => y(category.key) + 0.5 * y.bandwidth())
      .text((category) => category.key);

    keyLabels.exit().remove();
  }

  highlightItems(highlightItemIds = this.highlightedItemIds) {
    if (!this.group || !this.data?.property) {
      return;
    }
    const plotArea = this.plotAreaSel;
    const bars = plotArea.selectAll("rect");
    const property = this.data.property;
    const dimension = this.groupDimension;

    if (!highlightItemIds || highlightItemIds.length === 0) {
      bars.style("stroke-width", "0px");
      return;
    }

    bars.style("stroke-width", "0px").style("stroke", "red");
    highlightItemIds.forEach((itemId) => {
      // Highlight only records passing every filter, including this category selection.
      const filteredItems = dimension.top(Infinity);
      const record = filteredItems.find((item) => item.itemId === itemId);
      const categoryKey = record ? record[property] : undefined;
      bars
        .filter((category) => category.key === categoryKey)
        .style("stroke-width", "4px");
    });
  }

  remove() {
    this.group?.dispose();
    this.group = null;
    this.groupDimension = null;
    super.remove();
  }
}

export { MetaDataBarChart };
