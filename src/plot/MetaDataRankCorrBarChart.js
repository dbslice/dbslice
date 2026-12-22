// Compare each input property with one output across the current selection.
//
// MetaDataRankCorrBarChart orders bars by correlation magnitude and draws
// negative and positive correlations on opposite sides of zero.

import * as d3 from "d3v7";
import * as ss from "simple-statistics";
import { SvgPlotBase } from "./SvgPlotBase.js";

class MetaDataRankCorrBarChart extends SvgPlotBase {
  static componentType = "MetaDataRankCorrBarChart";

  constructor(options = {}) {
    options.layout = options.layout || {};
    options.layout.margin = options.layout.margin || { top: 5, right: 20, bottom: 30, left: 20 };
    super(options);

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

    this.dimId = this.filter?.continuousProperties.indexOf(this.data?.outputProperty);
    const outputDimension = this.filter?.continuousDims[this.dimId];
    if (!outputDimension || !this.data?.inputProperties?.length || width <= 0 || height <= 0) {
      plotArea.selectAll("*").remove();
      return;
    }

    // A sample rank correlation requires at least two selected observations.
    const selectedRows = outputDimension.top(Infinity);
    if (selectedRows.length < 2) {
      plotArea.selectAll("*").remove();
      return;
    }

    // Pair every input with the same rows in descending output order.
    // The installed sampleRankCorrelation uses row order to break ties.
    const inputProperties = this.data.inputProperties;
    const outputProperty = this.data.outputProperty;
    const outputValues = selectedRows.map((row) => row[outputProperty]);
    let correlations = inputProperties.map((name) => {
      const inputValues = selectedRows.map((row) => row[name]);
      const rankCorr = ss.sampleRankCorrelation(inputValues, outputValues);
      return { name, rankCorr };
    });

    correlations.sort((a, b) =>
      d3.ascending(Math.abs(a.rankCorr), Math.abs(b.rankCorr))
    );

    const removeZeroBar = layout.removeZeroBar ?? false;
    if (removeZeroBar) {
      correlations = correlations.filter((item) => Math.abs(item.rankCorr) > 0);
    }

    const correlationScale = d3.scaleLinear().range([0, width]).domain([-1, 1]);
    const propertyScale = d3
      .scaleBand()
      .range([0, height])
      .domain(correlations.map((d) => d.name))
      .padding([0.2])
      .align([0.5]);

    // Keep colours tied to the declared input order as filtering changes the bar order.
    const colour = layout.colourMap === undefined
      ? d3.scaleOrdinal().range(["cornflowerblue"])
      : d3.scaleOrdinal(layout.colourMap);
    colour.domain(inputProperties);

    const bars = plotArea.selectAll("rect").data(correlations, (d) => d.name);
    bars
      .enter()
      .append("rect")
      .attr("height", propertyScale.bandwidth())
      .attr("y", (d) => propertyScale(d.name))
      .attr("x", (d) => correlationScale(Math.min(d.rankCorr, 0)))
      .style("fill", (d) => colour(d.name))
      .merge(bars)
      .attr("x", (d) => correlationScale(Math.min(d.rankCorr, 0)))
      .attr("width", (d) => Math.abs(correlationScale(d.rankCorr) - correlationScale(0)))
      .attr("y", (d) => propertyScale(d.name))
      .attr("height", propertyScale.bandwidth());

    bars.exit().remove();

    const xAxisGroup = plotArea.select(".x-axis");
    if (xAxisGroup.empty()) {
      plotArea
        .append("g")
        .attr("transform", `translate(0,${height})`)
        .attr("class", "x-axis")
        .call(d3.axisBottom(correlationScale))
        .append("text")
        .attr("class", "x-axis-text")
        .attr("fill", "#000")
        .attr("x", width)
        .attr("y", margin.bottom - 2)
        .attr("text-anchor", "end")
        .text("Rank correlation");
    } else {
      xAxisGroup
        .attr("transform", `translate(0,${height})`)
        .call(d3.axisBottom(correlationScale));
      xAxisGroup.select(".x-axis-text").attr("x", width);
    }

    // The vertical axis marks zero. Labels sit at the left edge of the plot.
    const yAxisGroup = plotArea.select(".y-axis");
    if (yAxisGroup.empty()) {
      plotArea
        .append("g")
        .attr("class", "y-axis")
        .attr("transform", `translate(${correlationScale(0)},0)`)
        .call(d3.axisLeft(propertyScale).tickValues([]));
    } else {
      yAxisGroup
        .attr("transform", `translate(${correlationScale(0)},0)`)
        .call(d3.axisLeft(propertyScale).tickValues([]));
    }

    const propertyLabels = plotArea.selectAll(".keyLabel").data(correlations, (d) => d.name);
    propertyLabels
      .enter()
      .append("text")
      .attr("class", "keyLabel")
      .attr("x", 0)
      .attr("y", (d) => propertyScale(d.name) + 0.5 * propertyScale.bandwidth())
      .attr("dx", 5)
      .attr("dy", ".35em")
      .attr("text-anchor", "start")
      .attr("font-size", "0.8em")
      .text((d) => d.name);

    propertyLabels
      .attr("y", (d) => propertyScale(d.name) + 0.5 * propertyScale.bandwidth())
      .text((d) => d.name);

    propertyLabels.exit().remove();
  }
}

export { MetaDataRankCorrBarChart };
