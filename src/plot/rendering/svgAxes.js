// Draw quantitative SVG axes with titles, ticks and optional gridlines.
//
// drawHorizontalAxis serves labelled horizontal bars. drawAxes adds a vertical
// scale for histograms, scatter plots and profiles. Both use the current view.

import * as d3 from "d3v7";

export const svgMargin = { top: 26, right: 24, bottom: 40, left: 53 };

// Older boards reserved only 5 px above the data for a rotated Y title.
export function axisMargins(requested) {
  const margin = { ...svgMargin, ...requested };
  margin.top = Math.max(24, margin.top);
  margin.bottom = Math.max(36, margin.bottom);
  return margin;
}

function styleAxis(group) {
  group.attr("font-family", "system-ui, sans-serif")
    .attr("font-size", 11)
    .style("font-variant-numeric", "tabular-nums");
  group.select(".domain").attr("stroke", "none");
}

// Keep grids outside the axis groups. Otherwise their bounding boxes intercept
// pan and zoom gestures intended for the data area or the other axis.
function gridLines(group, axis, className, layout) {
  const values = layout.grid === false ? [] : axis.selectAll(".tick").data();
  return group.selectAll("." + className).data(values).join("line")
    .attr("class", "grid-line " + className)
    .attr("pointer-events", "none")
    .attr("stroke", "currentColor")
    .attr("stroke-opacity", 0.1)
    .lower();
}

function countTicks(axis, scale, ticks) {
  axis.tickValues(scale.ticks(ticks).filter(Number.isInteger)).tickFormat(d3.format("d"));
}

export function drawHorizontalAxis(group, { x, height, xLabel, layout, counts = false }) {
  const width = x.range()[1];
  // A requested tick count is a hint. Leave room for numeric labels as the plot narrows.
  const capacity = Math.max(1, Math.floor(width / 58));
  const ticks = layout.xTickNumber === undefined
    ? Math.max(1, Math.floor(width / 68))
    : Math.min(layout.xTickNumber, capacity);
  const bottom = d3.axisBottom(x).ticks(ticks).tickSizeOuter(0);
  const [start, end] = x.domain();
  if (counts) {
    countTicks(bottom, x, ticks);
  }
  if (layout.xTickFormat != null) {
    const format = start instanceof Date ? d3.timeFormat : d3.format;
    bottom.tickFormat(format(layout.xTickFormat));
  }

  const xAxis = group.selectAll(".axis-x").data([null]).join("g")
    .attr("class", "axis-x x-axis")
    .attr("transform", `translate(0,${height})`)
    .call(bottom)
    .call(styleAxis);
  gridLines(group, xAxis, "grid-x", layout)
    .attr("x1", x).attr("x2", x).attr("y2", height);

  let title = layout.xLabel ?? xLabel;
  if (title && +start !== +end && !/[→←]/.test(title)) {
    title = start < end ? `${title} →` : `← ${title}`;
  }
  xAxis.selectAll(".x-axis-label").data([title]).join("text")
    .attr("class", "x-axis-label x-axis-text")
    .attr("fill", "currentColor").attr("text-anchor", "end")
    .attr("x", width).attr("y", (layout.margin?.bottom ?? svgMargin.bottom) - 4)
    .text(title);
  return xAxis;
}

export function drawAxes(group, { x, y, xLabel, yLabel, layout, counts = false }) {
  const height = y.range()[0];
  const margin = { ...svgMargin, ...layout.margin };
  const xAxis = drawHorizontalAxis(group, { x, height, xLabel, layout });
  const ticks = layout.yTickNumber ?? Math.max(1, Math.floor(height / 34));
  const left = d3.axisLeft(y).ticks(ticks).tickSizeOuter(0);
  if (counts) {
    countTicks(left, y, ticks);
    xAxis.select(".domain").attr("stroke", "currentColor");
  }
  if (layout.yTickFormat != null) {
    left.tickFormat(d3.format(layout.yTickFormat));
  }

  const yAxis = group.selectAll(".axis-y").data([null]).join("g")
    .attr("class", "axis-y y-axis")
    .call(left)
    .call(styleAxis);
  gridLines(group, yAxis, "grid-y", layout)
    .attr("y1", y).attr("y2", y).attr("x2", x.range()[1]);

  const [low, high] = y.domain();
  let title = layout.yLabel ?? yLabel;
  if (title && low !== high && !/[↑↓]/.test(title)) {
    title = low < high ? `↑ ${title}` : `↓ ${title}`;
  }
  yAxis.selectAll(".y-axis-label").data([title]).join("text")
    .attr("class", "y-axis-label y-axis-text")
    .attr("fill", "currentColor").attr("text-anchor", "start")
    .attr("x", 3 - margin.left).attr("y", 13 - margin.top)
    .text(title);
  return { xAxis, yAxis };
}
