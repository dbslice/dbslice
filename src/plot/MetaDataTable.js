// Show the matching cases in dataset order, with their original typed IDs.
//
// The renderer owns the HTML table. The component supplies the population,
// follows the current selection and shares hover with other views.

import * as d3 from "d3v7";
import { Plot } from "./Plot.js";
import { category, commonLayout, emptyState, metadataData } from "./plotSchema.js";
import { metadataOptions, metadataSpec, prepareMetadata } from "./metadataInputs.js";

export const type = "MetaDataTable";
export const surface = "html";
export const title = "Metadata table";
export const fields = {};

const data = metadataData({});
data.properties.items.items.additionalProperties = category;
export const schema = {
  data,
  layout: {
    type: "object",
    additionalProperties: false,
    properties: { ...commonLayout, valueFormat: { type: "string" } },
  },
  state: emptyState,
};

export function getTitle() {
  return title;
}

export function prepareInputs(inputs, resources) {
  return prepareMetadata(inputs, resources, fields);
}

function pinFirstColumn(cells) {
  cells
    .style("position", "sticky")
    .style("left", "0")
    .style("background", "inherit")
    .style("text-align", "left");
}

export class Renderer {
  constructor({ element, onHighlight }) {
    this.element = element;
    this.onHighlight = onHighlight;
    this.highlighted = new Set();
    this.table = d3.select(element).append("table")
      .attr("class", "dbslice-metadata-table")
      .style("border-spacing", "0")
      .style("width", "100%")
      .style("white-space", "nowrap")
      .style("text-align", "right");
    this.head = this.table.append("thead")
      .style("position", "sticky")
      .style("top", "0")
      .style("z-index", "1")
      .append("tr")
      .style("background", "var(--dbslice-table-heading, #f5f2ec)");
    this.body = this.table.append("tbody");
  }

  update({ items = [], properties, layout = {} }) {
    // Keep the full headings through an empty selection. Inline rows may be sparse.
    const columns = new Set(properties ?? items.flatMap(item => Object.keys(item)));
    columns.delete("itemId");
    const names = [...columns];
    this.table.attr("aria-label", layout.title || title);
    this.head.selectAll("th")
      .data(["itemId", ...names], name => name)
      .join("th")
      .attr("scope", "col")
      .text(name => name);
    this.head.selectAll("th:first-child").call(pinFirstColumn);

    // Removing a hovered row does not fire pointerleave.
    if (this.hoveredId !== undefined && !items.some(item => item.itemId === this.hoveredId)) {
      this.clearHover();
    }
    // As in a scatter plot, D3 needs distinct join keys for 7 and "7".
    this.rows = this.body.selectAll("tr")
      .data(items, item => `${typeof item.itemId}:${item.itemId}`)
      .join("tr")
      .style("background", "var(--dbslice-table-background, white)")
      .on("pointerenter.table", (event, item) => {
        if (event.pointerType !== "touch") {
          this.hoveredId = item.itemId;
          this.onHighlight?.([item.itemId]);
        }
      })
      .on("pointerleave.table", event => {
        if (event.pointerType !== "touch") {
          this.clearHover();
        }
      });

    this.rows.selectAll("th")
      .data(item => [item.itemId])
      .join("th")
      .attr("scope", "row")
      .call(pinFirstColumn)
      .text(id => id);
    const format = layout.valueFormat ? d3.format(layout.valueFormat) : null;
    this.rows.selectAll("td")
      .data(item => names.map(name => Object.hasOwn(item, name) ? item[name] : ""))
      .join("td")
      .attr("title", value => format && typeof value === "number" ? value : null)
      .text(value => format && typeof value === "number" ? format(value) : value);

    this.table.selectAll("caption")
      .data(items.length ? [] : ["No cases match the current filters."])
      .join("caption")
      .lower()
      .style("caption-side", "bottom")
      .text(message => message);
    this.drawHighlight();
  }

  clearHover() {
    if (this.hoveredId !== undefined) {
      this.hoveredId = undefined;
      this.onHighlight?.([]);
    }
  }

  highlightItems(ids) {
    this.highlighted = new Set(ids);
    const matches = this.drawHighlight();
    if (matches) {
      const first = matches.filter(item => item.itemId === ids[0]);
      this.revealRow(first.node());
    }
  }

  drawHighlight() {
    this.body.selectAll("tr.highlighted")
      .classed("highlighted", false)
      .style("--dbslice-table-background", null);

    if (!this.rows || !this.highlighted.size) {
      return;
    }
    return this.rows.filter(item => this.highlighted.has(item.itemId))
      .classed("highlighted", true)
      .style("--dbslice-table-background", "var(--dbslice-table-highlight, #e6eef8)");
  }

  // Scroll only this table, and leave the row under the pointer in place.
  revealRow(row) {
    const area = this.element;
    if (!row || area.matches(":hover") || !area.clientHeight) {
      return;
    }
    const bounds = row.getBoundingClientRect();
    const top = this.head.node().getBoundingClientRect().bottom;
    const bottom = area.getBoundingClientRect().top + area.clientHeight;
    if (bounds.top < top) {
      area.scrollTop += bounds.top - top;
    } else if (bounds.bottom > bottom) {
      area.scrollTop += bounds.bottom - bottom;
    }
  }

  destroy() {
    this.clearHover();
    this.rows?.on(".table", null);
    this.onHighlight = null;
    this.table.remove();
  }
}

export class Component extends Plot {
  static componentType = type;

  constructor(options = {}) {
    super(metadataOptions(type, options));
  }

  toSpec() {
    return metadataSpec(this);
  }

  createPlotArea() {
    this.addPlotAreaDiv();
    // Scrolling and selecting text within the table must not drag or zoom the board.
    this.area = this.plotAreaSel
      .style("overflow", "auto")
      .attr("tabindex", 0)
      .on("wheel.table mousedown.table dblclick.table touchstart.table", event => {
        event.stopPropagation();
      });
    this.renderer = new Renderer({
      element: this.area.node(),
      onHighlight: ids => this.publishHighlight(ids),
    });
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
  }

  bindFilter(options) {
    this.renderer?.clearHover();
    return super.bindFilter(options);
  }

  updateContent() {
    const filter = this.filter;
    const dataset = filter && filter !== this.inlineFilter
      ? this.contextServices.getDataset(filter.datasetId)
      : null;
    const items = dataset?.data ?? this.data.items ?? [];
    const itemIds = filter?.itemIdsInFilter.state.itemIds;
    if (this.items !== items) {
      this.items = items;
      this.area.property("scrollLeft", 0);
    }
    if (this.itemIds !== itemIds) {
      this.itemIds = itemIds;
      this.area.property("scrollTop", 0);
    }

    // Crossfilter returns IDs in its own order. Preserve the original order of cases.
    const selected = itemIds && new Set(itemIds);
    const properties = dataset && [...dataset.continuousProperties, ...dataset.categoricalProperties];
    this.renderer.update({
      items: selected ? items.filter(item => selected.has(item.itemId)) : items,
      properties,
      layout: this.layout,
    });
  }

  highlightItems(ids) {
    this.renderer?.highlightItems(ids);
  }

  remove() {
    this.area?.on(".table", null);
    this.area = null;
    this.renderer?.destroy();
    this.renderer = null;
    super.remove();
  }
}
