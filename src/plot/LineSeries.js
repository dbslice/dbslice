// Display item profiles and group statistics on shared SVG axes.
//
// LineSeries draws individual profiles or a mean and sample deviation for each
// colour group. Each axis can zoom independently of the other.

import { bindLineCuts } from "./bindLineCuts.js";
import { initLineSelection } from "./ItemSelection.js";
import * as d3 from "d3v7";
import { SvgPlotBase } from "./SvgPlotBase.js";

class LineSeries extends SvgPlotBase {
  static componentType = "LineSeries";

  constructor(options = {}) {
    options.layout = options.layout || {};
    options.layout.margin = options.layout.margin || { top: 5, right: 20, bottom: 30, left: 53 };
    options.layout.highlightItems = options.layout.highlightItems ?? true;
    super(options);

    this.cutDefaultColor = this.layout.cutLineColor || "#d0d5db";
    this.cuts = [];

    // A wheel gesture may span several updates. Keep its dispatcher and refresh
    // its listeners when the scales or plot geometry change.
    this.zoom = {
      both: d3.zoom().scaleExtent([0.5, Infinity]),
      x: d3.zoom(),
      y: d3.zoom(),
    };
    this.xScale = null;
    this.yScale = null;
    this.xRange = null;
    this.yRange = null;
  }

  initBindings() {
    super.initBindings();
    initLineSelection(this);
  }

  updateContent() {
    const plotArea = this.plotAreaSel;
    const layout = this.layout;
    const width = this.plotAreaWidth;
    const height = this.plotAreaHeight;
    const hasPoints = this.data?.series?.some((series) => series.data?.length);

    if (width <= 0 || height <= 0 || !hasPoints) {
      this.releaseZoom();
      plotArea.selectAll("*").remove();
      d3.select(`#${this.id}`).select(".tool-tip").style("opacity", 0);
      this.cuts.forEach((cut) => {
        cut.line = null;
      });
      return;
    }

    const lineWidth = layout.lineWidth || 2.5;
    const panZoomEnabled = layout.panZoom !== false;
    this.cutDefaultColor = layout.cutLineColor || "#d0d5db";
    const margin = layout.margin;
    const enableTips = layout.enableTips !== false;
    const colours = lineColours(layout, this.highlightFilter);
    const clipId = `${this.id}-clip`;

    this.setRanges();
    this.setScales();
    const xScale = this.xScale;
    const yScale = this.yScale;

    if (!this.cuts.length) {
      bindLineCuts(this, this.xDataRange, this.yDataRange);
    }

    const profilePath = d3.line()
      .x((point) => xScale(point.x))
      .y((point) => yScale(point.y));

    // A mesh cut supplies independent endpoint pairs. Each pair starts a new SVG subpath.
    function segmentPaths(segments) {
      let path = "";
      segments.forEach((segment) => {
        const start = { x: segment[0][0], y: segment[0][1] };
        const end = { x: segment[1][0], y: segment[1][1] };
        path += profilePath([start, end]);
      });
      return path;
    }

    const line = layout.segmentedLine ? segmentPaths : profilePath;
    this.line = line;

    let clipRect = plotArea.select(".clip-rect");
    if (clipRect.empty()) {
      clipRect = plotArea.append("defs")
        .append("clipPath")
        .attr("id", clipId)
        .append("rect")
        .attr("class", "clip-rect")
        .style("position", "absolute");
    }
    clipRect
      .attr("width", width)
      .attr("height", height)
      .style("left", `${this.plotAreaLeft}px`)
      .style("top", `${this.plotAreaTop}px`);

    const focus = plotArea.select(".focus");
    if (focus.empty()) {
      plotArea.append("circle")
        .attr("class", "focus")
        .attr("fill", "none")
        .attr("r", 1);
    }

    if (!layout.xAxisMean && !layout.yAxisMean) {
      const allSeries = plotArea.selectAll(".plot-series")
        .data(this.data.series, (series) => series.itemId);

      const entered = allSeries.enter()
        .append("g")
        .attr("class", "plot-series")
        .attr("clip-path", `url(#${clipId})`);

      entered.append("path")
        .attr("class", "line")
        .style("fill", "none")
        .attr("clip-path", `url(#${clipId})`);

      entered.merge(allSeries)
        .order()
        .attr("series-name", (series) => series.label)
        .select("path.line")
        .style("stroke", colours.series)
        .style("stroke-width", `${lineWidth}px`)
        .attr("d", (series) => line(series.data));

      allSeries.exit().remove();
    }

    const bands = [];
    let bandPath;
    if (layout.xAxisMean) {
      bandPath = d3.area()
        .y((point) => yScale(point.y))
        .x0((point) => xScale(point.x0))
        .x1((point) => xScale(point.x1));
      appendMeanBands(bands, this.data.series, "x");
    }

    if (layout.yAxisMean) {
      bandPath = d3.area()
        .x((point) => xScale(point.x))
        .y0((point) => yScale(point.y0))
        .y1((point) => yScale(point.y1));
      appendMeanBands(bands, this.data.series, "y");
    }

    if (layout.xAxisMean || layout.yAxisMean) {
      const areas = plotArea.selectAll(".area").data(bands, (band) => band.c);
      areas.enter()
        .append("path")
        .attr("class", "area")
        .attr("fill", (band) => colours.group(band.c))
        .style("opacity", 0.5)
        .attr("clip-path", `url(#${clipId})`)
        .attr("d", (band) => bandPath(band.data));

      areas.attr("d", (band) => bandPath(band.data));
      areas.exit().remove();

      const meanLines = plotArea.selectAll(".mean-line").data(bands, (band) => band.c);
      meanLines.enter()
        .append("path")
        .attr("class", "mean-line")
        .style("stroke", (band) => colours.group(band.c))
        .style("stroke-width", `${lineWidth}px`)
        .style("fill", "none")
        .attr("clip-path", `url(#${clipId})`)
        .attr("d", (band) => line(band.data));

      meanLines
        .attr("d", (band) => line(band.data))
        .raise();
      meanLines.exit().remove();
    }

    this.addCutLines();

    const xAxis = d3.axisBottom(xScale);
    if (layout.xTickNumber !== undefined) {
      xAxis.ticks(layout.xTickNumber);
    }
    if (layout.xTickFormat !== undefined) {
      xAxis.tickFormat(d3.format(layout.xTickFormat));
    }

    const yAxis = d3.axisLeft(yScale);
    if (layout.yTickNumber !== undefined) {
      yAxis.ticks(layout.yTickNumber);
    }
    if (layout.yTickFormat !== undefined) {
      yAxis.tickFormat(d3.format(layout.yTickFormat));
    }

    let xAxisGroup = plotArea.select(".axis-x");
    if (xAxisGroup.empty()) {
      xAxisGroup = plotArea.append("g")
        .attr("transform", `translate(0,${height})`)
        .attr("class", "axis-x")
        .style("pointer-events", "bounding-box")
        .call(xAxis);
      xAxisGroup.append("text")
        .attr("class", "x-axis-text")
        .attr("fill", "#000")
        .attr("x", width)
        .attr("y", margin.bottom - 2)
        .attr("text-anchor", "end")
        .text(layout.xAxisLabel);
    } else {
      xAxisGroup.attr("transform", `translate(0,${height})`);
      xAxisGroup.call(xAxis);
      xAxisGroup.select(".x-axis-text").attr("x", width);
    }

    let yAxisGroup = plotArea.select(".axis-y");
    if (yAxisGroup.empty()) {
      yAxisGroup = plotArea.append("g")
        .attr("class", "axis-y")
        .style("pointer-events", "bounding-box")
        .call(yAxis);

      yAxisGroup.append("text")
        .attr("fill", "#000")
        .attr("transform", "rotate(-90)")
        .attr("x", 0)
        .attr("y", -margin.left + 15)
        .attr("text-anchor", "end")
        .text(layout.yAxisLabel);
    } else {
      yAxisGroup.call(yAxis);
    }

    const bindZoom = (target, axis) => {
      if (!panZoomEnabled) {
        target.on(".zoom", null);
        return;
      }

      // The plot and its two axes each keep a separate D3 transform. Apply just the
      // change since the latest gesture start or redraw to the current domains.
      const zoom = this.zoom[axis];
      let start = d3.zoomTransform(target.node());
      let xStart = xScale.copy();
      let yStart = yScale.copy();

      zoom.on("start", ({ transform }) => {
        start = transform;
        xStart = xScale.copy();
        yStart = yScale.copy();
      });

      zoom.on("zoom", ({ transform }) => {
        // Translation is in SVG pixels after applying the relative zoom factor.
        const k = transform.k / start.k;
        const dx = transform.x - k * start.x;
        const dy = transform.y - k * start.y;
        const change = d3.zoomIdentity.translate(dx, dy).scale(k);

        if (axis !== "y") {
          xScale.domain(change.rescaleX(xStart).domain());
          xAxisGroup.call(xAxis);
        }
        if (axis !== "x") {
          yScale.domain(change.rescaleY(yStart).domain());
          yAxisGroup.call(yAxis);
        }

        plotArea.selectAll(".line, .mean-line").attr("d", (series) => line(series.data));
        if (bandPath) {
          plotArea.selectAll(".area").attr("d", (band) => bandPath(band.data));
        }
        this.cuts.forEach((cut) => this.setCutLinePosition(cut.dimensionName));
      });
      target.call(zoom);
    };

    this.zoomArea = plotArea;
    bindZoom(plotArea, "both");
    bindZoom(xAxisGroup, "x");
    bindZoom(yAxisGroup, "y");

    const showTip = (event, label) => {
      d3.select(`#${this.id}`).select(".tool-tip")
        .style("opacity", 1)
        .html(`<span>${label}</span>`)
        .style("left", `${d3.pointer(event)[0]}px`)
        .style("top", `${d3.pointer(event)[1]}px`);
    };

    const showSeries = (event, series) => {
      plotArea.selectAll(".line").style("stroke", "#d3d3d3");
      d3.select(event.target)
        .style("stroke", colours.series)
        .style("stroke-width", "4px")
        .each(raiseSeries);

      showTip(event, series.label);
      this.publishHighlight([series.itemId]);
    };

    const resetSeries = () => {
      if (!layout.timeSync) {
        plotArea.selectAll(".line")
          .style("stroke", colours.series)
          .style("stroke-width", "2.5px");
      }
      d3.select(`#${this.id}`).select(".tool-tip").style("opacity", 0);
      this.publishHighlight([]);
    };

    const showMean = (event, band) => {
      plotArea.selectAll(".mean-line").style("stroke", "#d3d3d3");
      const areas = plotArea.selectAll(".area");
      areas.style("fill", "#d3d3d3");

      const groupKey = band.c;
      const targetLine = d3.select(event.target);
      areas.filter((area) => area.c == groupKey)
        .style("fill", (area) => colours.group(area.c))
        .style("opacity", 0.7)
        .raise();
      targetLine
        .style("stroke", (mean) => colours.group(mean.c))
        .style("stroke-width", "4px")
        .raise();
      showTip(event, band.c);
    };

    const resetMeans = () => {
      plotArea.selectAll(".area")
        .style("fill", (band) => colours.group(band.c))
        .style("opacity", 0.5);
      plotArea.selectAll(".mean-line")
        .style("stroke", (band) => colours.group(band.c))
        .style("stroke-width", "2.5px")
        .raise();

      d3.select(`#${this.id}`).select(".tool-tip").style("opacity", 0);
    };

    plotArea.selectAll(".line")
      .on("mouseover", enableTips ? showSeries : null)
      .on("mouseout", enableTips ? resetSeries : null);
    plotArea.selectAll(".mean-line")
      .on("mouseover", enableTips ? showMean : null)
      .on("mouseout", enableTips ? resetMeans : null);
  }

  releaseZoom() {
    for (const zoom of Object.values(this.zoom)) {
      zoom.on("start zoom", null);
    }
    if (this.zoomArea) {
      this.zoomArea.on(".zoom", null);
      this.zoomArea.selectAll(".axis-x, .axis-y").on(".zoom", null);
      this.zoomArea = null;
    }
  }

  remove() {
    this.releaseZoom();
    this.cuts = [];
    super.remove();
  }

  highlightItems(highlightItemIds = this.highlightedItemIds) {
    if (!this.highlightFilter) {
      return;
    }

    const plotArea = this.plotAreaSel;
    const lines = plotArea.selectAll(".line");
    const colours = lineColours(this.layout, this.highlightFilter);

    if (!highlightItemIds || highlightItemIds.length === 0) {
      lines
        .style("stroke-width", "2.5px")
        .style("stroke", colours.series);
      return;
    }

    lines
      .style("stroke-width", "2.5px")
      .style("stroke", "#d3d3d3");
    highlightItemIds.forEach((itemId) => {
      lines.filter((series) => series.itemId == itemId)
        .style("stroke", colours.series)
        .style("stroke-width", "4px")
        .each(raiseSeries);
    });
  }

  addCutLines() {
    if (!this.cuts.length) {
      return;
    }

    const publishCut = (dimensionName, cut) => {
      const setDimension = this.contextEvents?.dimensions?.set;
      if (setDimension) {
        setDimension.state = {
          name: dimensionName,
          dimensionState: { value: cut.value, brushing: cut.brushing },
        };
      }
      this.setCutLinePosition(dimensionName);
    };

    const cutLineDragStart = (dimensionName) => {
      const cut = this.cuts.find((entry) => entry.dimensionName == dimensionName);
      if (cut) {
        cut.brushing = true;
      }
      this.setCutLinePosition(dimensionName);
    };

    const cutLineDragged = (event, dimensionName) => {
      const cut = this.cuts.find((entry) => entry.dimensionName == dimensionName);
      if (!cut) {
        return;
      }

      // Convert the three-pixel inset to axis units at the current zoom.
      const insetPx = 3;
      const dx = Math.abs(this.xScale.invert(insetPx) - this.xScale.invert(0));
      const dy = Math.abs(this.yScale.invert(insetPx) - this.yScale.invert(0));
      if (cut.type == "x") {
        const x = this.xScale.invert(event.x);
        const fromLeft = d3.max([x, this.xRange[0] + dx]);
        cut.value = d3.min([fromLeft, this.xRange[1] - dx]);
      } else if (cut.type == "y") {
        const y = this.yScale.invert(event.y);
        const fromBottom = d3.max([y, this.yRange[0] + dy]);
        cut.value = d3.min([fromBottom, this.yRange[1] - dy]);
      }
      publishCut(dimensionName, cut);
    };

    const cutLineDragEnd = (dimensionName) => {
      const cut = this.cuts.find((entry) => entry.dimensionName == dimensionName);
      if (!cut) {
        return;
      }
      cut.brushing = false;
      publishCut(dimensionName, cut);
    };

    const plotArea = this.plotAreaSel;
    this.cuts.forEach((cut) => {
      const dimensionName = cut.dimensionName;
      if (!cut.line) {
        const drag = d3.drag()
          .on("start", () => cutLineDragStart(dimensionName))
          .on("drag", (event) => cutLineDragged(event, dimensionName))
          .on("end", () => cutLineDragEnd(dimensionName));

        cut.line = plotArea.append("path")
          .attr("class", "cut-line")
          .attr("id", `${dimensionName}-cut-line`)
          .attr("fill", "none")
          .attr("stroke", this.cutDefaultColor)
          .attr("stroke-width", 3)
          .style("opacity", 0.9)
          .attr("d", "")
          .attr("clip-path", `url(#${this.id}-clip)`)
          .call(drag);
      }
      this.setCutLinePosition(dimensionName);
    });
  }

  setCutLinePosition(dimensionName) {
    const cut = this.cuts.find((entry) => entry.dimensionName == dimensionName);
    if (!cut?.line) {
      return;
    }

    const cutLine = cut.line;
    let pathData;
    if (cut.type == "x") {
      const x = this.xScale(cut.value);
      pathData = `M ${x} 0 L ${x} ${this.plotAreaHeight}`;
    } else if (cut.type == "y") {
      const y = this.yScale(cut.value);
      pathData = `M 0 ${y} L ${this.plotAreaWidth} ${y}`;
    }
    cutLine.attr("d", pathData);

    if (cut.brushing) {
      cutLine.style("stroke", "#42d4f5");
    } else {
      cutLine.style("stroke", this.cutDefaultColor || "#d0d5db");
    }
  }

  setRanges() {
    let xMin;
    let xMax;
    let yMin;
    let yMax;

    if (!this.layout.segmentedLine) {
      const series = this.data.series;
      xMin = d3.min(series, (profile) => d3.min(profile.data, (point) => point.x));
      xMax = d3.max(series, (profile) => d3.max(profile.data, (point) => point.x));
      yMin = d3.min(series, (profile) => d3.min(profile.data, (point) => point.y));
      yMax = d3.max(series, (profile) => d3.max(profile.data, (point) => point.y));
    } else {
      // An unordered mesh segment can have an extreme at either endpoint.
      xMin = Infinity;
      xMax = -Infinity;
      yMin = Infinity;
      yMax = -Infinity;
      for (const series of this.data.series) {
        for (const segment of series.data) {
          for (const [x, y] of segment) {
            xMin = Math.min(xMin, x);
            xMax = Math.max(xMax, x);
            yMin = Math.min(yMin, y);
            yMax = Math.max(yMax, y);
          }
        }
      }
    }

    // Cuts use the sample extents. Only the automatic axis limits include padding.
    this.xDataRange = [xMin, xMax];
    this.yDataRange = [yMin, yMax];

    const xSpan = xMax - xMin;
    xMin -= 0.05 * xSpan;
    xMax += 0.05 * xSpan;

    const ySpan = yMax - yMin;
    yMin -= 0.05 * ySpan;
    yMax += 0.05 * ySpan;

    this.xRange = this.layout.xRange || [xMin, xMax];
    this.yRange = this.layout.yRange || [yMin, yMax];
  }

  setScales() {
    // Explicit ranges retain the current zoom when the plot is resized.
    if (!this.xScale || !this.layout.xRange) {
      if (this.layout.xscale == "time") {
        this.xScale = d3.scaleTime();
      } else {
        this.xScale = d3.scaleLinear();
      }
      this.xScale.domain(this.xRange);
    }
    this.xScale.range([0, this.plotAreaWidth]);

    if (!this.yScale || !this.layout.yRange) {
      this.yScale = d3.scaleLinear().domain(this.yRange);
    }
    this.yScale.range([this.plotAreaHeight, 0]);
  }
}

/** Use the same category order for drawing and restoring highlighted lines. */
function lineColours(layout, highlightFilter) {
  const palette = layout.colourMap === undefined ? d3.schemeTableau10 : layout.colourMap;
  const group = d3.scaleOrdinal(palette);
  if (Array.isArray(layout.cSet)) {
    group.domain(layout.cSet);
  } else if (layout.cSet !== undefined && highlightFilter) {
    group.domain(highlightFilter.categoricalUniqueValues[layout.cSet]);
  }

  const series = (profile) => profile.cKey !== undefined ? group(profile.cKey) : "cornflowerblue";
  return { group, series };
}

// Raise the enclosing series group so the highlighted path appears above its peers.
function raiseSeries() {
  const series = this.parentNode;
  series.parentNode.appendChild(series);
}

/**
 * Within a colour group, profiles share sample indices. Each profile has equal
 * weight and the first supplies the coordinate along the other axis.
 */
function appendMeanBands(bands, series, axis) {
  const groups = d3.group(series, (profile) => profile.cKey);
  for (const [colourKey, profiles] of groups) {
    const reference = profiles[0].data;
    const points = [];
    for (let i = 0; i < reference.length; i++) {
      const values = profiles.map((profile) => profile.data[i][axis]);
      // A single profile gets a zero-width band. D3 needs two samples for deviation.
      if (values.length === 1) {
        values.push(values[0]);
      }
      const mean = d3.mean(values);
      const deviation = d3.deviation(values);

      if (axis === "x") {
        points.push({
          y: reference[i].y,
          x: mean,
          x0: mean - deviation,
          x1: mean + deviation,
        });
      } else {
        points.push({
          x: reference[i].x,
          y: mean,
          y0: mean - deviation,
          y1: mean + deviation,
        });
      }
    }
    bands.push({ c: colourKey, data: points });
  }
}

export { LineSeries };
