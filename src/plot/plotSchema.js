// Share JSON Schema fragments for fields with the same meaning across plots.
//
// Each plot chooses its own inputs and adds its own display options.

import { formatSpecifier } from "d3v7";

export const nonblank = { type: "string", pattern: "\\S" };
export const itemId = {
  description: "Supply a nonblank string or a safe integer.",
  oneOf: [
    nonblank,
    { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER },
  ],
};

const spacing = { type: "number", minimum: 0 };
export const margin = {
  type: "object",
  additionalProperties: false,
  properties: { top: spacing, right: spacing, bottom: spacing, left: spacing },
};

export const commonLayout = {
  title: { type: "string" },
  icons: { type: "array", items: { enum: ["remove", "filter", "add"] } },
  highlightItems: { type: "boolean" },
};

export const emptyState = { type: "object", additionalProperties: false, properties: {} };
export const property = { ...nonblank, not: { const: "itemId" } };
export const category = { type: ["number", "string"] };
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

export function checkItemIds(rows, path) {
  const ids = new Set();
  for (const [i, row] of rows.entries()) {
    if (ids.has(row.itemId)) {
      throw new TypeError(`Duplicate itemId at ${path}[${i}].itemId.`);
    }
    ids.add(row.itemId);
  }
  return ids;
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

const points = {
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["x", "y"],
    properties: { x: { type: "number" }, y: { type: "number" } },
  },
};

export const lineData = {
  type: "object",
  additionalProperties: false,
  anyOf: [{ required: ["series"] }, { required: ["filterId"] }],
  properties: {
    filterId: nonblank,
    series: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["itemId", "data"],
        additionalProperties: false,
        properties: { itemId, label: text, cKey: category, data: points },
      },
    },
  },
};

export function validateLineData(data, layout = {}) {
  validateFormats(layout);
  checkItemIds(data.series ?? [], "data.series");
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
