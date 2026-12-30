// Draw labelled horizontal bars in the order supplied by the host.
//
// BarChartRenderer accepts counts or signed correlations. An optional callback
// reports the original category key. The host owns the selection and calculations.

import * as d3 from "d3v7";
import { drawHorizontalAxis } from "./svgAxes.js";

export class BarChartRenderer {
  constructor({ element, onSelect }) {
    this.root = d3.select(element).append("g").attr("class", "bar-chart");
    this.axes = this.root.append("g").attr("class", "axes");
    this.zero = this.root.append("line")
      .attr("class", "y-axis zero-line")
      .attr("stroke", "currentColor");
    this.rows = this.root.append("g")
      .attr("font-family", "system-ui, sans-serif")
      .style("font-variant-numeric", "tabular-nums");
    this.colour = d3.scaleOrdinal();
    this.highlights = new Set();
    this.onSelect = onSelect;
  }

  update({
    bars,
    selectedKeys = [],
    colourDomain,
    mode = "count",
    width,
    height,
    layout = {},
  }) {
    if (!this.root) {
      return;
    }
    if (width <= 0 || height <= 0) {
      this.root.attr("display", "none");
      return;
    }
    this.root.attr("display", null);

    const counts = mode === "count";
    const visible = layout.removeZeroBar ? bars.filter((bar) => bar.value !== 0) : bars;

    // Keep zero counts at the origin. Clamp tiny round-off beyond ±1 for perfect correlations.
    const domain = counts ? [0, d3.max(visible, (bar) => bar.value) || 1] : [-1, 1];
    const x = d3.scaleLinear().domain(domain).range([0, width]).clamp(true);
    const y = d3.scaleBand()
      .domain(visible.map((bar) => bar.key))
      .range([0, height])
      .padding(0.2);
    const xLabel = counts ? "Count" : "Rank correlation";
    drawHorizontalAxis(this.axes, { x, height, xLabel, layout, counts });
    this.zero.attr("x1", x(0)).attr("x2", x(0)).attr("y2", height);

    // Without a declared domain, remember colours as categories leave and re-enter.
    const palette = layout.colourByProperty ? d3.schemeTableau10 : [layout.colour ?? "#4682b4"];
    this.colour.range(layout.colourMap ?? palette);
    if (colourDomain) {
      this.colour.domain(colourDomain);
    }

    const selected = new Set(selectedKeys);
    const format = d3.format(layout.valueFormat ?? (counts ? "d" : ".2f"));
    const rows = this.rows.selectAll(".bar-row")
      // D3 stringifies join keys. Keep numeric and string categories distinct.
      .data(visible, (bar) => `${typeof bar.key}:${bar.key}`)
      .join(
        (enter) => this.createRows(enter),
        (update) => update,
        (exit) => exit.on(".bar", null).remove(),
      )
      .attr("transform", (bar) => `translate(0,${y(bar.key)})`);

    rows.select("rect")
      .attr("x", (bar) => x(Math.min(0, bar.value)))
      .attr("width", (bar) => Math.abs(x(bar.value) - x(0)))
      .attr("height", y.bandwidth())
      .style("fill", (bar) => this.colour(bar.key))
      .attr("fill-opacity", layout.fillOpacity ?? 0.7)
      .attr("opacity", (bar) => !selected.size || selected.has(bar.key) ? 1 : 0.2);

    // A light outline keeps labels legible over both the grid and a custom palette.
    rows.selectAll("text")
      .attr("y", y.bandwidth() / 2)
      .attr("dy", "0.35em")
      .attr("fill", "currentColor")
      .attr("stroke", "white")
      .attr("stroke-width", 3)
      .attr("stroke-linejoin", "round")
      .attr("paint-order", "stroke")
      .attr("font-size", Math.min(12, y.step() * 0.8));
    rows.select(".bar-key")
      .attr("class", counts ? "bar-key key-label" : "bar-key keyLabel")
      .attr("x", 5)
      .text((bar) => bar.key);
    rows.select(".bar-value")
      .attr("x", width - 5)
      .attr("text-anchor", "end")
      .text((bar) => format(bar.value));

    if (this.onSelect) {
      rows.attr("aria-pressed", (bar) => selected.has(bar.key));
    }
    this.drawHighlights();
  }

  createRows(enter) {
    const rows = enter.append("g").attr("class", "bar-row");
    rows.append("rect").attr("class", "bar");
    rows.append("text").attr("class", "bar-key");
    rows.append("text").attr("class", "bar-value");
    if (this.onSelect) {
      rows.attr("role", "button")
        .attr("tabindex", 0)
        .style("cursor", "pointer")
        .on("click.bar", (event, bar) => this.onSelect(bar.key))
        .on("keydown.bar", (event, bar) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            this.onSelect(bar.key);
          }
        });
    }
    return rows;
  }

  highlightItems(keys) {
    this.highlights = new Set(keys);
    this.drawHighlights();
  }

  drawHighlights() {
    this.rows?.selectAll(".bar")
      .style("stroke", "red")
      .style("stroke-width", (bar) => this.highlights.has(bar.key) ? "4px" : "0px");
  }

  destroy() {
    this.rows?.selectAll(".bar-row").on(".bar", null);
    this.root?.remove();
    this.root = null;
    this.axes = null;
    this.zero = null;
    this.rows = null;
    this.onSelect = null;
    this.highlights.clear();
  }
}
