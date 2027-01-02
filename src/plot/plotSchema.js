// Share JSON Schema fragments for fields with the same meaning across plots.
//
// Each plot chooses its own inputs and adds its own display options.

import { formatSpecifier } from "d3v7";
import {
  category, checkItemIds, itemId, itemIds, nonblank, selectedKeys, seriesSchema,
} from "../core/model/dataSchema.js";

export { category, checkItemIds, itemId, itemIds, nonblank, property } from "../core/model/dataSchema.js";

const spacing = { type: "number", minimum: 0 };
export const margin = {
  type: "object",
  additionalProperties: false,
  properties: { top: spacing, right: spacing, bottom: spacing, left: spacing },
};

export const commonLayout = {
  title: { type: "string" },
  icons: { type: "array", items: { enum: ["remove", "filter", "add", "pin"] } },
  highlightItems: { type: "boolean" },
  updateDuringBrushing: { type: "boolean" },
};

export const categoryState = {
  type: "object",
  additionalProperties: false,
  properties: { selectedKeys },
};

export const emptyState = { type: "object", additionalProperties: false, properties: {} };
const modelSource = {
  sourceId: nonblank,
  dimensions: {
    type: "object",
    additionalProperties: { oneOf: [nonblank, { type: "number" }] },
  },
};

// A single viewer identifies its own case. A template inherits the case
// and dataset from its group, so it cannot also supply them here.
export const modelData = {
  type: "object",
  additionalProperties: false,
  properties: { url: nonblank, itemId, datasetId: nonblank, ...modelSource },
  if: { required: ["sourceId"] },
  then: { required: ["datasetId", "itemId"], properties: { url: false } },
  else: { required: ["url"], properties: { datasetId: false, dimensions: false } },
};

export const modelTemplate = {
  type: "object",
  additionalProperties: false,
  properties: { url: { type: "string", pattern: "\\$\\{itemId\\}" }, ...modelSource },
  if: { required: ["sourceId"] },
  then: { properties: { url: false } },
  else: { required: ["url"], properties: { dimensions: false } },
};
export const colour = { type: "string", pattern: "^#[a-fA-F0-9]{6}$" };
export const colourMap = { type: "array", minItems: 1, items: colour };
export const opacity = { type: "number", minimum: 0, maximum: 1 };
const axisRange = {
  type: "array", minItems: 2, maxItems: 2, uniqueItems: true, items: { type: "number" },
};

const text = { type: "string" };
const flag = { type: "boolean" };
const ticks = { type: "integer", minimum: 1, maximum: 50 };
const horizontalAxis = {
  ...commonLayout, margin, xLabel: text, xTickNumber: ticks, xTickFormat: text, grid: flag,
};
export const axisLayout = {
  ...horizontalAxis, yLabel: text, yTickNumber: ticks, yTickFormat: text, enableTips: flag,
};
export const barLayout = {
  type: "object",
  additionalProperties: false,
  properties: {
    ...horizontalAxis, colour, colourMap, fillOpacity: opacity, colourByProperty: flag,
    removeZeroBar: flag, valueFormat: text,
  },
};
export const curveLayout = {
  ...axisLayout, colour, colourMap, xRange: axisRange, yRange: axisRange,
};
export const legendLayout = { legend: flag, legendTitle: text, legendFormat: text };

export function validateFormats(layout) {
  const names = [
    "xTickFormat", "yTickFormat", "valueFormat", "legendFormat", "toolTipXFormat", "toolTipYFormat",
  ];
  for (const name of names) {
    if (layout[name] === undefined || (name === "xTickFormat" && layout.xscale === "time")) {
      continue;
    }
    let format;
    try {
      format = formatSpecifier(layout[name]);
    } catch {
      throw new TypeError(`Invalid number format at layout.${name}.`);
    }
    // D3 allocates the requested padding for each tick label.
    if (format.width > 100) {
      throw new TypeError(`Expected at most 100 characters of padding at layout.${name}.`);
    }
  }
}

// A named filter refers to a population supplied later by the context.
export function metadataData(properties, required = Object.keys(properties)) {
  return {
    type: "object",
    additionalProperties: false,
    required,
    description: "Supply exactly one of items or filterId.",
    oneOf: [{ required: ["items"] }, { required: ["filterId"] }],
    properties: {
      ...properties,
      filterId: nonblank,
      items: {
        type: "array",
        minItems: 1,
        items: { type: "object", required: ["itemId"], properties: { itemId } },
      },
    },
  };
}

export function validateRows(items, measurements, key, layout = {}) {
  if (!items) {
    return;
  }
  checkItemIds(items, "data.items");
  for (const [i, row] of items.entries()) {
    for (const name of measurements) {
      if (!Object.hasOwn(row, name) || !Number.isFinite(row[name])) {
        throw new TypeError(`Expected a finite number at data.items[${i}].${name}.`);
      }
    }
    if (key !== undefined) {
      const value = row[key];
      if (!Object.hasOwn(row, key) || (!Number.isFinite(value) && typeof value !== "string")) {
        throw new TypeError(`Expected a category at data.items[${i}].${key}.`);
      }
      if (layout.legendFormat && typeof value !== "number") {
        throw new TypeError(`layout.legendFormat requires a numeric key at data.items[${i}].${key}.`);
      }
    }
  }
}

const lineCuts = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["type", "dimensionName"],
    properties: { type: { enum: ["x", "y"] }, dimensionName: nonblank, value: { type: "number" } },
  },
};

export const lineLayout = {
  ...curveLayout,
  filterId: nonblank,
  xAxisLabel: text,
  yAxisLabel: text,
  lineWidth: { type: "number", exclusiveMinimum: 0 },
  panZoom: flag,
  cSet: { oneOf: [nonblank, { type: "array", items: category, uniqueItems: true }] },
  cuts: lineCuts,
};

// A pin can resume a different filter from the one used for highlighting.
export const selectionFields = {
  filterId: nonblank, datasetId: nonblank, itemIds, followFilterId: nonblank,
};

const lineSelection = {
  type: "object",
  additionalProperties: false,
  description: "Supply series, follow a filterId or pin itemIds on a datasetId.",
  anyOf: [{ required: ["series"] }, { required: ["filterId"] }, { required: ["datasetId"] }],
  not: { anyOf: [{ required: ["sourceId", "series"] }, { required: ["filterId", "datasetId"] }] },
  dependentRequired: {
    datasetId: ["itemIds"],
    itemIds: ["datasetId"],
    followFilterId: ["itemIds"],
    maxItems: ["sourceId"],
  },
  properties: {
    ...selectionFields,
    series: seriesSchema,
    sourceId: nonblank,
    maxItems: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  },
};

// A single file has no case selection. Per-case templates live on the dataset.
export const lineData = {
  type: "object",
  if: { required: ["url"] },
  then: {
    additionalProperties: false,
    properties: {
      url: nonblank,
      itemId,
      transform: nonblank,
      config: { type: "object" },
    },
  },
  else: lineSelection,
};

export function validateLineData(data, layout = {}, multiplePerItem = false) {
  validateFormats(layout);
  if (!multiplePerItem) {
    checkItemIds(data.series ?? [], "data.series");
  }
  if (data.url) {
    if (data.url.includes("${")) {
      throw new TypeError("Use a named source for a per-case URL template.");
    }
    if (layout.filterId && data.itemId == null) {
      throw new TypeError("A single profile file needs data.itemId to share highlights.");
    }
  }
  if (layout.legendFormat) {
    if (Array.isArray(layout.cSet) && layout.cSet.some(key => typeof key !== "number")) {
      throw new TypeError("layout.legendFormat requires numeric keys in layout.cSet.");
    }
    for (const [i, row] of (data.series ?? []).entries()) {
      if (typeof row.cKey === "string") {
        throw new TypeError(`layout.legendFormat requires a numeric key at data.series[${i}].cKey.`);
      }
    }
  }
  const cuts = layout.cuts ?? [];
  if (new Set(cuts.map(cut => cut.dimensionName)).size !== cuts.length) {
    throw new TypeError("Expected distinct dimension names in layout.cuts.");
  }
}
