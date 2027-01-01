// Draw profiles, sample statistics and movable cuts.
//
// Renderer owns scales, zoom and gestures. Component binds board selections,
// cut dimensions and highlights while keeping the source profiles intact.

import * as d3 from "d3v7";
import { captureMouseDrag } from "./rendering/captureMouseDrag.js";
import { axisMargins, drawAxes, svgMargin } from "./rendering/svgAxes.js";
import { drawColourLegend } from "./rendering/svgLegend.js";

import { bindLineCuts } from "./bindLineCuts.js";
import { checkJson, checkSchema } from "../core/model/checkJson.js";
import { seriesSchema } from "../core/model/dataSchema.js";
import { checkSourceItems, Source } from "../core/model/Source.js";
import { ItemSelection } from "./ItemSelection.js";
import {
  colour, emptyState, legendLayout, lineData, lineLayout, nonblank, validateLineData,
} from "./plotSchema.js";
import { SvgPlotBase } from "./SvgPlotBase.js";

export const type = "LineSeries";
export const title = "Line plot · SVG";
export const sourceType = "lineSeries";
export const surface = "svg";

export const schema = {
  data: lineData,
  layout: {
    type: "object",
    additionalProperties: false,
    properties: {
      ...lineLayout,
      ...legendLayout,
      cProperty: nonblank,
      xscale: { enum: ["linear", "time"] },
      xAxisMean: { type: "boolean" },
      yAxisMean: { type: "boolean" },
      cutLineColor: colour,
    },
  },
  state: emptyState,
};

export function prepareInputs(inputs, resources) {
  return prepareLineInputs(type, inputs, resources);
}

// Both surfaces accept the same profiles. A source supplies selected samples
// on demand, while inline samples retain their full population.
export function prepareLineInputs(type, inputs, resources) {
  const { data, layout } = inputs;
  function checkProfiles(resolved, multiplePerItem = false) {
    validateLineData(resolved, layout, multiplePerItem);
    checkMean(resolved, layout);
  }
  if (!resources) {
    if (data.url) {
      Source.checkSpec({ type: sourceType, ...data }, "data");
    }
    checkProfiles(data);
    return inputs;
  }

  const prepared = { ...inputs, spec: { type, ...inputs } };
  if (data.sourceId || data.url) {
    if (data.url && layout?.filterId) {
      const filter = resources.getFilter(layout.filterId);
      if (!filter) {
        throw new TypeError(`Unknown filter "${layout.filterId}".`);
      }
      checkSourceItems(resources.getDataset(filter.datasetId), [data.itemId]);
    }
    const source = Source.resolve(data, resources, sourceType);
    // Check resident profiles once, including cases outside the current brush.
    checkProfiles(source.data ?? data);
    prepared.source = source;
    if (!source.data) {
      prepared.checkData = result => {
        if (result.series.length) {
          checkJson(result.series, "data.series");
          checkSchema(result.series, seriesSchema, "data.series");
          checkProfiles(result, source.multiplePerItem);
        }
      };
    }
    return prepared;
  }
  if (!data.filterId && !data.datasetId) {
    checkProfiles(data);
    return prepared;
  }

  const filter = data.filterId && resources.getFilter(data.filterId);
  if (data.filterId && !filter) {
    throw new TypeError(`Unknown filter "${data.filterId}".`);
  }
  const datasetId = filter?.datasetId ?? data.datasetId;
  const dataset = resources.getDataset(datasetId);
  if (!dataset?.data) {
    throw new TypeError(`Missing dataset "${datasetId}" for ${type}.`);
  }
  if (data.itemIds) {
    checkSourceItems(dataset, data.itemIds);
  }
  const series = data.series ?? dataset.series;
  if (!series) {
    throw new TypeError(`Missing series for ${type} on dataset "${dataset.id}".`);
  }

  // A programmatically registered table may never have passed a schema check.
  if (!data.series && !dataset.spec) {
    checkJson(series, "data.series");
    checkSchema(series, seriesSchema, "data.series");
  }
  // Dataset already checked membership of its own declared profiles.
  if (data.series || !dataset.spec) {
    const ids = new Set(dataset.data.map(row => row.itemId));
    for (const { itemId } of series) {
      if (!ids.has(itemId)) {
        throw new TypeError(`Unknown profile itemId "${itemId}" on dataset "${dataset.id}".`);
      }
    }
  }

  const resolved = { ...data, series };
  checkProfiles(resolved);
  return { ...prepared, data: resolved, filter };
}

function checkMean(data, layout = {}) {
  if (layout.xAxisMean && layout.yAxisMean) {
    throw new TypeError("Choose either layout.xAxisMean or layout.yAxisMean.");
  }
  if (data.series && (layout.xAxisMean || layout.yAxisMean)) {
    // The mean and deviation compare samples at the same index within a group.
    const counts = new Map();
    for (const [i, profile] of data.series.entries()) {
      const { cKey, data: samples } = profile;
      if (counts.has(cKey) && counts.get(cKey) !== samples.length) {
        throw new TypeError(`Mismatched sample count at data.series[${i}].data.`);
      }
      counts.set(cKey, samples.length);
    }
  }
}

let nextClipId = 0;

export class Renderer {
  constructor({ element, tooltip, onHighlight, onCut }) {
    this.element = element;
    this.tooltip = d3.select(tooltip);
    this.onHighlight = onHighlight;
    this.onCut = onCut;
    this.highlighted = new Set();
    this.colour = d3.scaleOrdinal();

    do {
      this.clipId = `dbslice-lines-clip-${++nextClipId}`;
    } while (element.ownerDocument.getElementById(this.clipId));
  }

  update({ series = [], width, height, layout = {}, colourDomain, cuts = layout.cuts }) {
    if (!this.element) {
      return;
    }
    const profiles = series.filter((profile) => profile.data?.length);
    if (width <= 0 || height <= 0 || !profiles.length) {
      this.releaseDrawing();
      return;
    }

    if (!this.root) {
      this.createDrawing();
    }
    this.tooltip.style("opacity", 0);
    this.layout = layout;
    this.lineWidth = layout.lineWidth ?? 2.5;
    this.width = width;

    // The full category order keeps colours stable when only a subset is visible.
    const domain = colourDomain ?? (Array.isArray(layout.cSet) ? layout.cSet : null);
    const property = layout.cProperty ?? (typeof layout.cSet === "string" ? layout.cSet : "");
    if (domain || this.colourProperty !== property) {
      this.colour.domain(domain ?? []);
    }
    this.colourProperty = property;
    this.colour.range(layout.colourMap ?? d3.schemeTableau10);
    const keyed = profiles.filter((profile) => profile.cKey !== undefined);
    for (const profile of keyed) {
      this.colour(profile.cKey);
    }

    let legendHeight = 0;
    if (keyed.length) {
      legendHeight = drawColourLegend(this.legend, {
        colour: this.colour,
        title: property,
        yLabel: layout.yLabel ?? layout.yAxisLabel,
        layout,
        width,
        height,
      });
    } else {
      this.legend.selectAll("*").remove();
    }
    this.height = height - legendHeight;
    this.area.attr("transform", `translate(0,${legendHeight})`);
    this.area.selectAll(".clip-rect, .zoom-area").attr("width", width).attr("height", this.height);

    this.setScales(profiles);
    this.bindProfiles(profiles);
    this.setCuts(cuts);
    const { xAxis, yAxis } = this.drawView();

    // Gridlines extend into the data. Give each axis a separate hit area in its margin.
    const margin = layout.margin ?? {};
    xAxis.selectAll(".axis-hit").data([null]).join("rect")
      .attr("class", "axis-hit").attr("fill", "transparent")
      .attr("width", width).attr("height", margin.bottom ?? svgMargin.bottom).lower();
    const left = margin.left ?? svgMargin.left;
    yAxis.selectAll(".axis-hit").data([null]).join("rect")
      .attr("class", "axis-hit").attr("fill", "transparent")
      .attr("x", -left).attr("width", left).attr("height", this.height).lower();

    if (layout.panZoom === false) {
      this.releaseZoom();
    } else {
      this.bindZoom(this.area, "both");
      this.bindZoom(xAxis, "x");
      this.bindZoom(yAxis, "y");
    }
  }

  createDrawing() {
    this.root = d3.select(this.element).append("g").attr("class", "line-series");
    this.legend = this.root.append("g").attr("class", "legend");
    this.area = this.root.append("g");
    this.area.append("defs").append("clipPath").attr("id", this.clipId)
      .append("rect").attr("class", "clip-rect");
    this.area.append("rect").attr("class", "zoom-area").attr("fill", "transparent");
    this.axes = this.area.append("g");
    this.marks = this.area.append("g").attr("clip-path", `url(#${this.clipId})`);
    this.guides = this.area.append("g").attr("clip-path", `url(#${this.clipId})`);
    this.zoom = {
      both: d3.zoom().scaleExtent([0.5, Infinity]),
      x: d3.zoom(),
      y: d3.zoom(),
    };
  }

  setScales(profiles) {
    const layout = this.layout;
    if (layout.segmentedLine) {
      // Mesh segments need both endpoints, including when their order is reversed.
      let xMin = Infinity;
      let xMax = -Infinity;
      let yMin = Infinity;
      let yMax = -Infinity;
      for (const profile of profiles) {
        for (const segment of profile.data) {
          for (const [x, y] of segment) {
            xMin = Math.min(xMin, x);
            xMax = Math.max(xMax, x);
            yMin = Math.min(yMin, y);
            yMax = Math.max(yMax, y);
          }
        }
      }
      this.xDataRange = [xMin, xMax];
      this.yDataRange = [yMin, yMax];
    } else {
      this.xDataRange = sampleRange(profiles, "x");
      this.yDataRange = sampleRange(profiles, "y");
    }

    // Explicit ranges keep their current zoom through a resize. A changed
    // range or scale type establishes a new view, even with the same samples.
    const time = layout.xscale === "time";
    if (time !== this.time || !sameRange(layout.xRange, this.xRange)) {
      this.xRange = layout.xRange?.slice() ?? paddedRange(this.xDataRange);
      this.xScale = time ? d3.scaleTime() : d3.scaleLinear();
      this.xScale.domain(this.xRange);
      this.time = time;
    }
    if (!sameRange(layout.yRange, this.yRange)) {
      this.yRange = layout.yRange?.slice() ?? paddedRange(this.yDataRange);
      this.yScale = d3.scaleLinear().domain(this.yRange);
    }
    this.xScale.range([0, this.width]);
    this.yScale.range([this.height, 0]);
  }

  bindProfiles(profiles) {
    const { xAxisMean, yAxisMean, enableTips } = this.layout;
    const showMeans = xAxisMean || yAxisMean;
    const meanAxis = xAxisMean ? "x" : "y";
    const bands = showMeans ? meanBands(profiles, meanAxis) : [];
    const visibleProfiles = showMeans ? [] : profiles;

    // Snapshot labels distinguish timesteps of the same case. Keep numeric and string
    // IDs distinct even after D3 converts join keys to strings.
    const groups = this.marks.selectAll(".plot-series")
      .data(visibleProfiles, (profile, i) => {
        if (profile.itemId == null) {
          return `index:${i}`;
        }
        return JSON.stringify([profile.itemId, profile.label]);
      })
      .join(
        (enter) => {
          const group = enter.append("g").attr("class", "plot-series");
          group.append("path").attr("class", "line").attr("fill", "none");
          return group;
        },
        (update) => update,
        (exit) => {
          exit.select(".line").on(".profile", null);
          exit.remove();
        }
      )
      .attr("series-name", (profile) => profile.label ?? profile.itemId);
    this.lines = groups.select(".line");
    this.areas = this.marks.selectAll(".area").data(bands).join("path").attr("class", "area");
    this.means = this.marks.selectAll(".mean-line").data(bands)
      .join("path").attr("class", "mean-line").attr("fill", "none").raise();

    this.drawHighlight();
    this.highlightMean();
    const tips = enableTips !== false;
    this.lines.on(".profile", null);
    this.means.on(".profile", null);
    if (tips) {
      this.lines
        .on("mouseover.profile", (event, profile) => {
          this.lines.style("stroke", "#d3d3d3");
          d3.select(event.currentTarget)
            .style("stroke", this.lineColour(profile.cKey))
            .style("stroke-width", "4px")
            .each(raiseSeries);
          this.showTip(event, profile.label ?? profile.itemId);
          if (profile.itemId != null) {
            this.onHighlight?.([profile.itemId]);
          }
        })
        .on("mouseout.profile", (event, profile) => {
          this.tooltip.style("opacity", 0);
          if (!this.layout.timeSync) {
            this.drawHighlight();
          }
          if (profile.itemId != null) {
            this.onHighlight?.([]);
          }
        });
      this.means
        .on("mouseover.profile", (event, band) => {
          this.highlightMean(band);
          this.showTip(event, band.c);
        })
        .on("mouseout.profile", () => {
          this.tooltip.style("opacity", 0);
          this.highlightMean();
        });
    }
    if (this.tooltip.empty()) {
      this.marks.selectAll(".line, .mean-line").selectAll("title")
        .data((row) => tips ? [row] : [])
        .join("title").text((row) => row.label ?? row.itemId ?? row.c);
    }
  }

  drawView() {
    const x = this.xScale;
    const y = this.yScale;
    const { layout } = this;
    const axes = drawAxes(this.axes, {
      x,
      y,
      xLabel: layout.xAxisLabel,
      yLabel: layout.yAxisLabel,
      layout,
    });

    if (layout.segmentedLine) {
      // Each segment is an independent SVG subpath, so gaps stay open.
      const segment = d3.line().x((point) => x(point[0])).y((point) => y(point[1]));
      this.lines.attr("d", (profile) => profile.data.map((pair) => segment(pair)).join(""));
    } else {
      const line = d3.line().x((point) => x(point.x)).y((point) => y(point.y));
      this.lines.attr("d", (profile) => line(profile.data));
      this.means.attr("d", (band) => line(band.data));
      if (!this.areas.empty()) {
        const area = d3.area();
        if (layout.xAxisMean) {
          area.y((p) => y(p.y)).x0((p) => x(p.x0)).x1((p) => x(p.x1));
        } else {
          area.x((p) => x(p.x)).y0((p) => y(p.y0)).y1((p) => y(p.y1));
        }
        this.areas.attr("d", (band) => area(band.data));
      }
    }
    this.drawCuts();
    return axes;
  }

  resetZoom() {
    if (!this.root) {
      return;
    }
    this.xScale.domain(this.xRange);
    this.yScale.domain(this.yRange);
    this.area.property("__zoom", d3.zoomIdentity);
    this.axes.selectAll(".axis-x, .axis-y").property("__zoom", d3.zoomIdentity);
    this.drawView();
  }

  bindZoom(target, axis) {
    const zoom = this.zoom[axis];
    let start = d3.zoomTransform(target.node());
    let xStart = this.xScale.copy();
    let yStart = this.yScale.copy();
    zoom.extent([[0, 0], [this.width, this.height]])
      .on("start", ({ sourceEvent, transform }) => {
        if (sourceEvent?.type === "mousedown") {
          this.cancelZoom = captureMouseDrag(sourceEvent, "zoom");
        }
        start = transform;
        xStart = this.xScale.copy();
        yStart = this.yScale.copy();
      })
      .on("zoom", ({ transform }) => {
        // Each target has a separate transform. Apply its change since the
        // gesture began to the current view, preserving zoom on the other axis.
        const k = transform.k / start.k;
        const dx = transform.x - k * start.x;
        const dy = transform.y - k * start.y;
        const change = d3.zoomIdentity.translate(dx, dy).scale(k);
        if (axis !== "y") {
          this.xScale.domain(change.rescaleX(xStart).domain());
        }
        if (axis !== "x") {
          this.yScale.domain(change.rescaleY(yStart).domain());
        }
        this.drawView();
      })
      .on("end", ({ sourceEvent }) => {
        if (sourceEvent?.type === "mouseup") {
          this.cancelZoom = null;
        }
      });
    target.call(zoom);
  }

  /** A changed binding ends the old gesture before the new guides are drawn. */
  setCuts(cuts = []) {
    if (!this.root) {
      return;
    }
    const active = this.activeCut?.cut;
    if (active && !cuts.some((cut) => cut.dimensionName === active.dimensionName && cut.type === active.type)) {
      this.cancelCutDrag();
    }
    const displayed = cuts.map((cut) => {
      const bounds = cut.type === "x" ? this.xDataRange : this.yDataRange;
      return { ...cut, value: cut.value ?? d3.mean(bounds) };
    });
    this.cutLines = this.guides.selectAll(".cut-line")
      .data(displayed, (cut) => cut.dimensionName)
      .join("path", (update) => update, (exit) => exit.on(".drag", null).remove())
      .attr("class", "cut-line")
      .attr("fill", "none")
      .attr("stroke-width", 3)
      .style("opacity", 0.9);

    if (this.onCut && displayed.length) {
      const drag = d3.drag()
        .on("start", ({ sourceEvent }, cut) => {
          this.cancelCutDrag();
          const cancel = sourceEvent.type === "mousedown" ? captureMouseDrag(sourceEvent, "drag") : null;
          this.activeCut = { cut, original: cut.value, cancel };
          cut.brushing = true;
          this.drawCuts();
        })
        .on("drag", (event, cut) => {
          if (this.activeCut?.cut !== cut) {
            return;
          }
          const horizontal = cut.type === "x";
          const scale = horizontal ? this.xScale : this.yScale;
          const bounds = horizontal ? this.xRange : this.yRange;
          // Convert the three-pixel inset to data units at the current zoom.
          const [min, max] = d3.extent(bounds, Number);
          const distance = Math.abs(scale.invert(3) - scale.invert(0));
          const inset = Math.min(distance, (max - min) / 2);
          const value = +scale.invert(horizontal ? event.x : event.y);
          cut.value = Math.max(min + inset, Math.min(max - inset, value));
          this.publishCut(cut);
        })
        .on("end", (event, cut) => {
          if (this.activeCut?.cut !== cut) {
            return;
          }
          this.activeCut = null;
          cut.brushing = false;
          this.publishCut(cut);
        });
      this.cutLines.call(drag);
    }
    this.drawCuts();
  }

  // Restore the last committed position so linked views can leave preview mode.
  cancelCutDrag() {
    if (!this.activeCut) {
      return;
    }
    const { cut, original, cancel } = this.activeCut;
    this.activeCut = null;
    cancel?.();
    this.publishCut({ dimensionName: cut.dimensionName, value: original, brushing: false });
  }

  publishCut({ dimensionName, value, brushing }) {
    this.setCut({ dimensionName, value, brushing });
    this.onCut({ dimensionName, value, brushing });
  }

  setCut({ dimensionName, value, brushing }) {
    if (!this.root) {
      return;
    }
    const cut = this.cutLines.data().find((entry) => entry.dimensionName === dimensionName);
    if (cut) {
      cut.value = value;
      cut.brushing = brushing;
      this.drawCuts();
    }
  }

  drawCuts() {
    this.cutLines.attr("d", (cut) => {
      if (cut.type === "x") {
        const x = this.xScale(cut.value);
        return `M ${x} 0 L ${x} ${this.height}`;
      }
      const y = this.yScale(cut.value);
      return `M 0 ${y} L ${this.width} ${y}`;
    }).style("stroke", (cut) => {
      return cut.brushing ? "#42d4f5" : this.layout.cutLineColor ?? "#d0d5db";
    });
  }

  showTip(event, label) {
    if (!this.tooltip.empty()) {
      const [left, top] = d3.pointer(event, this.tooltip.node().offsetParent);
      this.tooltip.text(label ?? "")
        .style("opacity", 1)
        .style("left", `${left}px`)
        .style("top", `${top}px`);
    }
  }

  lineColour(key) {
    return key === undefined ? this.layout.colour ?? "#4682b4" : this.colour(key);
  }

  highlightItems(ids) {
    this.highlighted = new Set(ids);
    this.drawHighlight();
  }

  drawHighlight() {
    if (!this.lines) {
      return;
    }
    const active = this.highlighted.size > 0;
    const colour = (profile) => this.lineColour(profile.cKey);
    this.lines
      .style("stroke-width", `${this.lineWidth}px`)
      .style("stroke", active ? "#d3d3d3" : colour);
    if (active) {
      this.lines.filter((profile) => this.highlighted.has(profile.itemId))
        .style("stroke", colour)
        .style("stroke-width", "4px")
        .each(raiseSeries);
    }
  }

  highlightMean(selected) {
    const colour = (band) => {
      return selected && selected !== band ? "#d3d3d3" : this.lineColour(band.c);
    };
    this.areas.style("fill", colour).style("opacity", (band) => band === selected ? 0.7 : 0.5);
    this.means.style("stroke", colour)
      .style("stroke-width", (band) => band === selected ? "4px" : `${this.lineWidth}px`);
    this.areas.filter((band) => band === selected).raise();
    this.means.raise();
  }

  releaseZoom() {
    this.cancelZoom?.();
    this.cancelZoom = null;
    for (const zoom of Object.values(this.zoom)) {
      zoom.on("start zoom end", null);
    }
    this.area.interrupt().on(".zoom", null);
    this.axes.selectAll(".axis-x, .axis-y").interrupt().on(".zoom", null);
  }

  releaseDrawing() {
    if (!this.root) {
      return;
    }
    this.releaseZoom();
    this.cancelCutDrag();
    this.cutLines?.on(".drag", null);
    this.marks.selectAll(".line, .mean-line").on(".profile", null);
    this.tooltip.style("opacity", 0);
    this.root.remove();
    this.root = null;
    this.legend = null;
    this.area = null;
    this.axes = null;
    this.marks = null;
    this.guides = null;
    this.lines = null;
    this.areas = null;
    this.means = null;
    this.cutLines = null;
  }

  destroy() {
    this.releaseDrawing();
    this.element = null;
    this.tooltip = null;
    this.onHighlight = null;
    this.onCut = null;
    this.highlighted.clear();
  }
}

function sampleRange(series, axis) {
  const lower = d3.min(series, (profile) => d3.min(profile.data, (point) => point[axis]));
  const upper = d3.max(series, (profile) => d3.max(profile.data, (point) => point[axis]));
  return [lower, upper];
}

function paddedRange([min, max]) {
  // Numeric arithmetic also handles Date samples in milliseconds.
  const padding = 0.05 * (max - min);
  return [+min - padding, +max + padding];
}

function sameRange(requested, previous) {
  return requested && previous && +requested[0] === +previous[0] && +requested[1] === +previous[1];
}

function raiseSeries() {
  this.parentNode.parentNode.appendChild(this.parentNode);
}

/**
 * Profiles in a group share sample indices. Each profile has equal weight and
 * the first supplies the coordinate along the other axis.
 */
function meanBands(series, axis) {
  const bands = [];
  for (const [c, profiles] of d3.group(series, (profile) => profile.cKey)) {
    const data = profiles[0].data.map((reference, i) => {
      const values = profiles.map((profile) => profile.data[i][axis]);
      const mean = d3.mean(values);
      // A singleton has no sample deviation. Show a zero-width band.
      const deviation = d3.deviation(values) ?? 0;
      if (axis === "x") {
        return { y: reference.y, x: mean, x0: mean - deviation, x1: mean + deviation };
      }
      return { x: reference.x, y: mean, y0: mean - deviation, y1: mean + deviation };
    });
    bands.push({ c, data });
  }
  return bands;
}

export function canBindLineFilter(plot, filter) {
  const datasetId = plot.source
    ? plot.source.dataset?.id
    : plot.profileDatasetId ?? plot.filter?.datasetId;
  return datasetId == null || filter.datasetId === datasetId;
}

export function initLineSelection(plot) {
  if (!plot.source) {
    plot.bindFilterFromData();
    plot.profileDatasetId = plot.filter?.datasetId ?? plot.data.datasetId;
    if (plot.profileDatasetId && plot.data.series) {
      plot.itemSelection = new ItemSelection(plot, plot.data, () => plot.requestUpdate());
    }
    return;
  }
  const binding = plot.fetchData ?? plot.declaredData;
  if (plot.source.perItem && binding) {
    plot.itemSelection = new ItemSelection(plot, binding, () => plot.requestDataUpdate());
    return;
  }
  plot.bindHighlight({ filterId: plot.layout.filterId ?? plot.fetchData?.filterId });
}

/** Sources already apply the selection when reading. Filter resident plot data here. */
export function selectedLineSeries(plot) {
  const series = plot.data?.series ?? [];
  if (plot.source) {
    return series;
  }
  const ids = plot.itemSelection?.itemIds ?? plot.filteredItemIds;
  if (!ids) {
    return series;
  }
  // Preserve sample coordinates, typed IDs and the original series order.
  const selected = new Set(ids);
  return series.filter(profile => selected.has(profile.itemId));
}

/** Use the full population for colour keys so a brush cannot reassign a profile's colour. */
export function lineColourDomain(plot) {
  const property = plot.layout.cSet ?? plot.source?.config?.cProperty;
  if (Array.isArray(property)) {
    return property;
  }

  const dataset = plot.source?.dataset;
  if (dataset && property) {
    const categories = dataset.categoricalUniqueValues?.[property];
    if (categories != null) {
      return categories;
    }
    const colourKeys = dataset.data.map(row => row[property]);
    return [...new Set(colourKeys)];
  }

  let fullSeries = plot.source?.data?.series;
  if (!fullSeries) {
    const filter = plot.filter ?? plot.highlightFilter;
    const domain = property ? filter?.categoricalUniqueValues?.[property] : undefined;
    if (domain || plot.source || (!plot.filter && !plot.itemSelection)) {
      return domain;
    }
    fullSeries = plot.data?.series ?? [];
  }

  const colourKeys = fullSeries.map(profile => profile.cKey);
  const definedKeys = colourKeys.filter(key => key !== undefined);
  return [...new Set(definedKeys)];
}

export class Component extends SvgPlotBase {
  static componentType = type;

  constructor(options = {}) {
    const { layout = {} } = options;
    super({
      ...options,
      layout: {
        ...layout,
        margin: axisMargins(layout.margin),
        highlightItems: layout.highlightItems ?? true,
      },
    });
    this.lineRenderer = null;
    this.cuts = [];
  }

  canBindFilter(filter) {
    return canBindLineFilter(this, filter);
  }

  toSpec() {
    if (this.itemSelection) {
      return this.itemSelection.updateSpec(super.toSpec());
    }
    return this.filteredSpec();
  }

  initBindings() {
    super.initBindings();
    initLineSelection(this);
  }

  updateContent() {
    if (!this.lineRenderer) {
      const element = this.plotAreaSel.node();
      this.lineRenderer = new Renderer({
        element,
        tooltip: element.parentElement.querySelector(".tool-tip"),
        onHighlight: (ids) => this.publishHighlight(ids),
        onCut: ({ dimensionName, value, brushing }) => {
          const cut = this.cuts.find((entry) => entry.dimensionName === dimensionName);
          if (!cut) {
            return;
          }
          cut.value = value;
          cut.brushing = brushing;
          const setDimension = this.contextEvents.dimensions?.set;
          if (setDimension) {
            setDimension.state = { name: dimensionName, dimensionState: { value, brushing } };
          }
        },
      });
    }

    const layout = this.layout;
    const renderer = this.lineRenderer;
    renderer.update({
      series: selectedLineSeries(this),
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      layout,
      colourDomain: lineColourDomain(this),
      cuts: this.boundCuts === layout.cuts ? this.cuts : [],
    });

    // Defaults use the unpadded sample bounds from the first non-empty render.
    if (renderer.root && this.boundCuts !== layout.cuts) {
      this.releaseBindings("dimensions:cuts");
      this.cuts = [];
      bindLineCuts(this, renderer.xDataRange, renderer.yDataRange);
      this.boundCuts = layout.cuts;
      renderer.setCuts(this.cuts);
    }
  }

  resetZoom() {
    this.lineRenderer?.resetZoom();
  }

  setCutLinePosition(dimensionName) {
    const cut = this.cuts.find((entry) => entry.dimensionName === dimensionName);
    if (cut) {
      this.lineRenderer?.setCut(cut);
    }
  }

  highlightItems(ids = this.highlightedItemIds) {
    this.lineRenderer?.highlightItems(ids);
  }

  remove() {
    this.lineRenderer?.destroy();
    this.lineRenderer = null;
    this.cuts = [];
    super.remove();
  }
}
