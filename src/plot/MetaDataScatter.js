// Draw an SVG scatter plot with optional joining lines and linked highlights.
//
// Renderer handles local zoom and reports typed item IDs. Component supplies
// the current population and the full dataset's bounds and colour domain.

import * as d3 from "d3v7";
import { captureMouseDrag } from "./rendering/captureMouseDrag.js";
import { drawAxes } from "./rendering/svgAxes.js";
import { drawColourLegend } from "./rendering/svgLegend.js";

import {
  curveLayout, emptyState, legendLayout, metadataData, nonblank, opacity, property,
} from "./plotSchema.js";
import {
  canBindMetadata, metadataChartOptions, metadataSpec, prepareMetadata,
} from "./metadataInputs.js";
import { SvgPlotBase } from "./SvgPlotBase.js";

export const type = "MetaDataScatter";
export const surface = "svg";
export const title = "Scatter plot";
export const fields = { xProperty: "continuous", yProperty: "continuous", cProperty: "colour" };

const columnNames = { type: "array", minItems: 1, items: nonblank, uniqueItems: true };
export const schema = {
  data: metadataData(
    {
      xProperty: { ...property, title: "X" },
      yProperty: { ...property, title: "Y" },
      cProperty: { ...property, title: "Colour by" },
    },
    ["xProperty", "yProperty"]
  ),
  layout: {
    type: "object",
    additionalProperties: false,
    properties: {
      ...curveLayout,
      ...legendLayout,
      opacity,
      fillOpacity: opacity,
      noAxesAutoScale: { type: "boolean" },
      groupBy: columnNames,
      orderBy: nonblank,
      toolTipProperties: columnNames,
      toolTipXFormat: { type: "string" },
      toolTipYFormat: { type: "string" },
    },
  },
  state: emptyState,
};

export function getTitle({ yProperty }) {
  return yProperty;
}

export function prepareInputs(inputs, resources) {
  const { layout = {} } = inputs;
  return prepareMetadata(inputs, resources, fields, items => {
    const columns = [...(layout.groupBy ?? []), ...(layout.toolTipProperties ?? [])];
    if (layout.orderBy) {
      columns.push(layout.orderBy);
    }
    for (const [i, row] of items.entries()) {
      for (const column of columns) {
        if (!Object.hasOwn(row, column)) {
          throw new TypeError(`Unknown field at data.items[${i}].${column}.`);
        }
      }
      if (row.label !== undefined && typeof row.label !== "string") {
        throw new TypeError(`Expected text at data.items[${i}].label.`);
      }
    }
  });
}

let nextClipId = 0;

export class Renderer {
  constructor({ element, onHighlight, tooltip }) {
    this.element = element;
    this.onHighlight = onHighlight;
    this.tooltip = d3.select(tooltip);
    this.highlighted = new Set();
    this.colour = d3.scaleOrdinal();
    this.transform = d3.zoomIdentity;

    // A board and an independent figure can appear in the same document.
    do {
      this.clipId = `dbslice-scatter-clip-${++nextClipId}`;
    } while (element.ownerDocument.getElementById(this.clipId));
  }

  update({
    items = [],
    xProperty,
    yProperty,
    cProperty,
    fullExtents = {},
    colourDomain,
    width,
    height,
    layout = {},
  }) {
    if (!this.element) {
      return;
    }

    const axesChanged = this.xProperty !== xProperty || this.yProperty !== yProperty;
    const limitsChanged = layout.xRange?.[0] !== this.xRange?.[0]
      || layout.xRange?.[1] !== this.xRange?.[1]
      || layout.yRange?.[0] !== this.yRange?.[0]
      || layout.yRange?.[1] !== this.yRange?.[1];
    if (axesChanged || limitsChanged) {
      this.releaseDrawing();
      this.transform = d3.zoomIdentity;
      this.xProperty = xProperty;
      this.yProperty = yProperty;
      this.xRange = layout.xRange?.slice();
      this.yRange = layout.yRange?.slice();
    }

    const extentX = layout.noAxesAutoScale && fullExtents[xProperty];
    const extentY = layout.noAxesAutoScale && fullExtents[yProperty];
    const missingBounds = !items.length && (!(layout.xRange || extentX) || !(layout.yRange || extentY));
    if (!xProperty || !yProperty || missingBounds || width <= 0 || height <= 0) {
      this.releaseDrawing();
      return;
    }

    if (!this.area) {
      this.createDrawing();
    }
    this.tooltip.style("opacity", 0);
    this.layout = layout;
    if (this.cProperty !== cProperty || colourDomain?.length) {
      this.colour.domain(colourDomain ?? []);
    }
    this.cProperty = cProperty;
    this.colour.range(layout.colourMap ?? d3.schemeTableau10);

    // Resolve colours before drawing either the legend or highlighted points.
    // With no supplied domain the scale remembers categories across selections.
    if (cProperty) {
      for (const item of items) {
        this.colour(item[cProperty]);
      }
    }
    const legendHeight = drawColourLegend(this.legend, {
      colour: cProperty ? this.colour : null,
      title: cProperty,
      yLabel: yProperty,
      layout,
      width,
      height,
    });
    this.area.attr("transform", `translate(0,${legendHeight})`);
    height -= legendHeight;

    // Autoscale an untouched view. After a zoom or pan keep the same data window,
    // even if the visible rows change or a resize changes the translation in CSS pixels.
    const { k, x, y } = this.transform;
    if (k === 1 && x === 0 && y === 0) {
      this.baseX = d3.scaleLinear().domain(layout.xRange ?? paddedRange(xProperty, extentX));
      this.baseY = d3.scaleLinear().domain(layout.yRange ?? paddedRange(yProperty, extentY));
    } else if (width !== this.width || height !== this.height) {
      const dx = x * width / this.width;
      const dy = y * height / this.height;
      this.transform = d3.zoomIdentity.translate(dx, dy).scale(k);
    }
    this.width = width;
    this.height = height;
    this.baseX.range([0, width]);
    this.baseY.range([height, 0]);
    this.zoom.extent([[0, 0], [width, height]]);
    this.area.selectAll(".clip-rect, .zoom-area").attr("width", width).attr("height", height);

    let lines = [];
    if (layout.groupBy?.length) {
      const keys = layout.groupBy.map((property) => (row) => row[property]);
      const orderBy = layout.orderBy ?? xProperty;
      lines = d3.flatGroup(items, ...keys)
        .map((group) => group.at(-1))
        .filter((rows) => rows.length > 1)
        .map((rows) => d3.sort(rows, (row) => row[orderBy]));
    }
    this.lines = this.marks.selectAll(".joining-line")
      .data(lines)
      .join("path")
      .attr("class", "joining-line")
      .style("stroke", "#848484")
      .style("fill", "none")
      .style("stroke-width", "2.5px")
      .lower();

    // D3 stringifies join keys. Include the type so 7 and "7" can share a location.
    this.points = this.marks.selectAll(".point")
      .data(items, (row) => `${typeof row.itemId}:${row.itemId}`)
      .join("circle")
      .attr("class", "point")
      .attr("item-id", (row) => row.itemId)
      .attr("r", 5)
      .attr("fill-opacity", layout.fillOpacity ?? 0.5)
      .on("mouseover.scatter", (event, row) => this.showPoint(event, row))
      .on("mouseout.scatter", () => {
        this.tooltip.style("opacity", 0);
        this.points.attr("r", 5);
        this.drawHighlight();
        this.onHighlight?.([]);
      });

    if (this.tooltip.empty()) {
      this.points.selectAll("title")
        .data((row) => layout.enableTips === false ? [] : [row])
        .join("title")
        .text((row) => this.pointLabel(row));
    }

    this.drawHighlight();
    this.area.call(this.zoom.transform, this.transform);

    function paddedRange(property, original) {
      const [min, max] = original || d3.extent(items, (row) => row[property]);
      const span = max - min;
      return [min - 0.1 * span, max + 0.1 * span];
    }
  }

  createDrawing() {
    this.root = d3.select(this.element).append("g").attr("class", "scatter");
    this.legend = this.root.append("g").attr("class", "legend");
    this.area = this.root.append("g").attr("class", "scatter-area");
    this.axes = this.area.append("g").attr("class", "axes");
    this.area.append("defs").append("clipPath").attr("id", this.clipId)
      .append("rect").attr("class", "clip-rect");
    this.area.append("rect").attr("class", "zoom-area").attr("fill", "transparent");
    this.marks = this.area.append("g").attr("clip-path", `url(#${this.clipId})`);

    this.zoom = d3.zoom()
      .scaleExtent([0.01, Infinity])
      .on("start", ({ sourceEvent }) => {
        if (sourceEvent?.type === "mousedown") {
          this.cancelDrag = captureMouseDrag(sourceEvent, "zoom");
        }
      })
      .on("end", () => {
        this.cancelDrag = null;
      })
      .on("zoom", ({ transform }) => this.drawView(transform));
    this.area.call(this.zoom);
  }

  resetZoom() {
    this.area?.call(this.zoom.transform, d3.zoomIdentity);
  }

  drawView(transform) {
    this.transform = transform;
    const x = transform.rescaleX(this.baseX);
    const y = transform.rescaleY(this.baseY);
    drawAxes(this.axes, {
      x,
      y,
      xLabel: this.xProperty,
      yLabel: this.yProperty,
      layout: this.layout,
    });

    const xValue = (row) => x(row[this.xProperty]);
    const yValue = (row) => y(row[this.yProperty]);
    this.points.attr("cx", xValue).attr("cy", yValue);
    this.lines.attr("d", d3.line().x(xValue).y(yValue));
  }

  pointLabel(row) {
    const { toolTipXFormat, toolTipYFormat, toolTipProperties } = this.layout;
    const x = row[this.xProperty];
    const y = row[this.yProperty];
    const xText = toolTipXFormat ? d3.format(toolTipXFormat)(x) : x;
    const yText = toolTipYFormat ? d3.format(toolTipYFormat)(y) : y;
    const label = toolTipProperties
      ? toolTipProperties.map((property) => row[property]).join("; ")
      : row.label;
    return `${label || row.itemId}: ${this.xProperty}=${xText}, ${this.yProperty}=${yText}`;
  }

  showPoint(event, row) {
    this.points.style("opacity", 0.2);
    d3.select(event.currentTarget).style("opacity", 1).attr("r", 7);
    if (!this.tooltip.empty() && this.layout.enableTips !== false) {
      const [left, top] = d3.pointer(event, this.tooltip.node().offsetParent);
      this.tooltip.text(this.pointLabel(row))
        .style("opacity", 1)
        .style("left", `${left}px`)
        .style("top", `${top - 30}px`);
    }
    this.onHighlight?.([row.itemId]);
  }

  highlightItems(ids) {
    this.highlighted = new Set(ids);
    this.drawHighlight();
  }

  drawHighlight() {
    if (!this.points) {
      return;
    }
    const opacity = this.layout.opacity ?? 1;
    const colour = this.cProperty
      ? (row) => this.colour(row[this.cProperty])
      : this.layout.colour ?? this.layout.colourMap?.[0] ?? "#4682b4";
    const active = this.highlighted.size > 0;
    this.points
      .style("opacity", active ? 0.2 : opacity)
      .style("stroke", active ? "#d3d3d3" : colour)
      .style("stroke-width", active ? "0px" : "1.5px")
      .style("fill", active ? "#d3d3d3" : colour);
    if (active) {
      this.points.filter((row) => this.highlighted.has(row.itemId))
        .style("fill", colour)
        .style("opacity", opacity)
        .style("stroke", "red")
        .style("stroke-width", "2px")
        .raise();
    }
  }

  releaseDrawing() {
    if (!this.area) {
      return;
    }

    this.cancelDrag?.();
    this.cancelDrag = null;
    this.zoom.on("start zoom end", null);
    this.points?.on(".scatter", null);
    this.area.interrupt().on(".zoom", null);
    this.root.remove();
    this.tooltip.style("opacity", 0);
    this.area = null;
    this.points = null;
    this.lines = null;
    this.marks = null;
    this.root = null;
    this.axes = null;
    this.legend = null;
  }

  destroy() {
    this.releaseDrawing();
    this.element = null;
    this.tooltip = null;
    this.onHighlight = null;
    this.highlighted.clear();
  }
}

export class Component extends SvgPlotBase {
  static componentType = type;

  constructor(options = {}) {
    super(metadataChartOptions(type, options, { highlightItems: true }));
    this.dimId = null;
    this.scatterRenderer = null;
    this.boundFilter = null;
  }

  toSpec() {
    return metadataSpec(this);
  }

  canBindFilter(filter) {
    return canBindMetadata(this, filter, fields);
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
  }

  updateContent() {
    const { xProperty, yProperty, cProperty } = this.data ?? {};
    const filter = this.filter;
    this.dimId = filter?.continuousProperties.indexOf(xProperty);
    const dimension = filter?.continuousDims?.[this.dimId];

    if (this.boundFilter !== filter) {
      this.scatterRenderer?.destroy();
      this.scatterRenderer = null;
      this.boundFilter = filter;
      this.colourProperty = undefined;
      this.colourDomain = undefined;
    }
    if (!filter) {
      return;
    }

    if (!this.scatterRenderer) {
      const element = this.plotAreaSel.node();
      this.scatterRenderer = new Renderer({
        element,
        tooltip: element.parentElement.querySelector(".tool-tip"),
        onHighlight: (ids) => {
          if (filter === this.filter) {
            this.publishHighlight(ids);
          }
        },
      });
    }

    if (this.colourProperty !== cProperty) {
      this.colourProperty = cProperty;
      this.colourDomain = filter.categoricalUniqueValues?.[cProperty];
      if (cProperty && !this.colourDomain) {
        // Use the full population so filtering preserves colours for a continuous key.
        let fullRows;
        if (filter === this.inlineFilter) {
          fullRows = this.data.items;
        } else {
          const dataset = this.contextState?.datasets?.find(entry => entry.id === filter.datasetId);
          fullRows = dataset?.data;
        }
        if (fullRows) {
          const colourKeys = fullRows.map(row => row[cProperty]);
          this.colourDomain = [...new Set(colourKeys)];
        }
      }
    }

    const visibleRows = dimension?.top(Infinity) ?? [];
    this.scatterRenderer.update({
      items: visibleRows,
      xProperty,
      yProperty,
      cProperty,
      fullExtents: filter.continuousExtents,
      colourDomain: this.colourDomain,
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      layout: this.layout,
    });
  }

  resetZoom() {
    this.scatterRenderer?.resetZoom();
  }

  highlightItems(ids = this.highlightedItemIds) {
    this.scatterRenderer?.highlightItems(ids);
  }

  remove() {
    this.scatterRenderer?.destroy();
    this.scatterRenderer = null;
    this.boundFilter = null;
    super.remove();
  }
}
