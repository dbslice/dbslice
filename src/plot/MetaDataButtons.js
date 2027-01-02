// Select discrete metadata values with native HTML buttons.
//
// Renderer keeps the original keys behind the display labels. Component shares
// counts, selections and highlighted cases with the other plots on the filter.

import * as d3 from "d3v7";
import { Plot } from "./Plot.js";
import { categoryState, commonLayout, metadataData, nonblank, property } from "./plotSchema.js";
import {
  canBindMetadata, categoryGroup, categorySelection, highlightedCategories,
  metadataOptions, metadataSpec, prepareCategories, restoreCategories,
} from "./metadataInputs.js";

export const type = "MetaDataButtons";
export const surface = "html";
export const title = "Buttons";
export const fields = { property: "categorical" };

export const schema = {
  data: metadataData({ property: { ...property, title: "Property" } }),
  layout: {
    type: "object",
    additionalProperties: false,
    properties: {
      ...commonLayout,
      selection: { enum: ["single", "multiple"] },
      allLabel: nonblank,
      numCols: { type: "integer", minimum: 1 },
      valueScale: { type: "number", exclusiveMinimum: 0 },
      valueFormat: { type: "string" },
    },
  },
  state: categoryState,
};

export function getTitle({ property }) {
  return property;
}

export function prepareInputs(inputs, resources) {
  return prepareCategories(inputs, resources, fields);
}

export { categorySelection as filterSelection };

export class Renderer {
  constructor({ element, onSelect }) {
    this.area = d3.select(element).classed("dbslice-metadata-buttons", true);
    this.onSelect = onSelect;
    this.highlighted = new Set();
  }

  update({ categories, selectedKeys = [], layout = {} }) {
    const { numCols, allLabel, valueScale = 1, valueFormat } = layout;
    const format = valueFormat ? d3.format(valueFormat) : String;
    const selected = new Set(selectedKeys);
    // Null represents the optional clear button. Category keys are strings or numbers.
    const choices = allLabel ? [{ key: null }, ...categories] : categories;
    this.area
      .style("display", numCols ? "grid" : "flex")
      .style("grid-template-columns", numCols ? `repeat(${numCols}, minmax(0, 1fr))` : null);
    this.buttons = this.area.selectChildren("button.dbslice-category")
      .data(choices, d => `${typeof d.key}:${d.key}`)
      .join(
        enter => enter.append("button")
          .attr("class", "dbslice-category")
          .attr("type", "button")
          .on("click.buttons", (event, d) => this.onSelect?.(d.key)),
        update => update,
        exit => exit.on(".buttons", null).remove(),
      )
      .attr("aria-pressed", d => d.key === null ? !selected.size : selected.has(d.key))
      .property("disabled", d => d.value === 0 && !selected.has(d.key))
      .text(({ key }) => {
        if (key === null) {
          return allLabel;
        }
        return typeof key === "number" ? format(key * valueScale) : key;
      });
    this.highlightItems(this.highlighted);
  }

  highlightItems(keys) {
    this.highlighted = new Set(keys);
    this.buttons?.classed("highlighted", d => this.highlighted.has(d.key));
  }

  destroy() {
    this.buttons?.on(".buttons", null).remove();
    this.buttons = null;
    this.onSelect = null;
    this.area.classed("dbslice-metadata-buttons", false)
      .style("display", null)
      .style("grid-template-columns", null);
  }
}

export class Component extends Plot {
  static componentType = type;
  static selectionKey = "selectedKeys";

  constructor(options = {}) {
    super(metadataOptions(type, options));
  }

  toSpec() {
    return metadataSpec(this, "selectedKeys");
  }

  canBindFilter(filter) {
    return canBindMetadata(this, filter, fields);
  }

  createPlotArea() {
    this.addPlotAreaDiv();
    this.area = this.plotAreaSel
      .on("wheel.buttons mousedown.buttons dblclick.buttons touchstart.buttons", event => {
        event.stopPropagation();
      });
  }

  initBindings() {
    super.initBindings();
    this.bindFilterFromData();
    restoreCategories(this);
  }

  bindFilter(options) {
    const previous = this.filter;
    const filter = super.bindFilter(options);
    if (previous !== filter) {
      this.releaseGroup();
    }
    return filter;
  }

  updateContent() {
    const { filter } = this;
    const dimId = filter?.categoricalProperties.indexOf(this.data?.property);
    const dimension = filter?.categoricalDims?.[dimId];
    if (dimension !== this.dimension) {
      this.releaseGroup();
    }
    if (!dimension) {
      return;
    }
    if (!this.group) {
      this.dimension = dimension;
      this.group = categoryGroup(this, dimension);
      this.renderer = new Renderer({
        element: this.area.node(),
        onSelect: key => this.selectKey(dimId, key),
      });
    }
    this.renderer.update({
      categories: this.group.all(),
      selectedKeys: filter.categoricalFilterSelected[dimId],
      layout: this.layout,
    });
  }

  selectKey(dimId, key) {
    const request = this.filter.requestSetCategoricalFilter;
    if (key === null) {
      request.state = { dimId, selectedKeys: [], brushing: false };
    } else if (this.layout.selection === "single") {
      const current = this.filter.categoricalFilterSelected[dimId];
      const repeated = current?.length === 1 && current[0] === key;
      if (repeated && this.layout.allLabel) {
        return;
      }
      request.state = { dimId, selectedKeys: repeated ? [] : [key], brushing: false };
    } else {
      request.state = { dimId, value: key, brushing: false };
    }
  }

  highlightItems(ids = this.highlightedItemIds) {
    if (this.dimension) {
      const keys = highlightedCategories(this.dimension, this.data.property, ids);
      this.renderer.highlightItems(keys);
    }
  }

  releaseGroup() {
    this.renderer?.destroy();
    this.renderer = null;
    this.group?.dispose?.();
    this.group = null;
    this.dimension = null;
  }

  remove() {
    this.area?.on(".buttons", null);
    this.area = null;
    this.releaseGroup();
    super.remove();
  }
}
