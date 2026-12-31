// Prepare the case table for a session without registering it in a Context.
//
// validateDatasetSpec checks declarations before asset access. prepareDataset
// reads a permitted table through the host and retains its original declaration.

import { Dataset } from "../model/Dataset.js";
import { getPlotDefinition } from "../../plot/getComponentFromType.js";
import { category, checkItemIds, itemId, lineData, nonblank } from "../../plot/plotSchema.js";
import { checkFields, checkJson, checkSchema } from "./checkJson.js";

// Dataset stores extents and categories in objects keyed by column name.
const propertyName = {
  ...nonblank,
  not: { enum: [...Object.getOwnPropertyNames(Object.prototype), "prototype"] },
};
const propertyList = { type: "array", items: propertyName, uniqueItems: true };
const rows = {
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    required: ["itemId"],
    properties: { itemId },
    propertyNames: propertyName,
    additionalProperties: category,
  },
};
const dimension = {
  type: "object",
  required: ["min", "max", "step"],
  additionalProperties: false,
  properties: {
    min: { type: "number" },
    max: { type: "number" },
    step: { type: "number", exclusiveMinimum: 0 },
  },
};
const source = {
  type: "object",
  required: ["id", "type"],
  additionalProperties: false,
  description: "Supply one of url or urlTemplate.",
  oneOf: [{ required: ["url"] }, { required: ["urlTemplate"] }],
  properties: {
    id: nonblank,
    title: nonblank,
    type: { enum: ["lineSeries", "triMesh", "gltf", "tiles"] },
    url: nonblank,
    urlTemplate: nonblank,
    transform: nonblank,
    config: { type: "object" },
    dimensions: { type: "object", propertyNames: propertyName, additionalProperties: dimension },
  },
};

export const datasetSchema = {
  type: "object",
  required: ["id"],
  additionalProperties: false,
  description: "Supply a URL or inline items and optional series.",
  oneOf: [{ required: ["url"] }, { required: ["items"] }],
  dependentRequired: { series: ["items"] },
  properties: {
    id: nonblank,
    url: nonblank,
    items: rows,
    series: lineData.properties.series,
    categoricalProperties: propertyList,
    continuousProperties: propertyList,
    sources: { type: "array", items: source },
  },
};

// Sessions already checked against sessionSchema only need these relationships.
export function checkDataset(spec) {
  const ids = new Set();
  for (const [i, source] of (spec.sources ?? []).entries()) {
    const path = `dataset.sources[${i}]`;
    if (ids.has(source.id)) {
      throw new TypeError(`Duplicate source ID "${source.id}" at ${path}.`);
    }
    ids.add(source.id);
    for (const [name, { min, max }] of Object.entries(source.dimensions ?? {})) {
      if (min > max) {
        throw new TypeError(`Expected min <= max at ${path}.dimensions.${name}.`);
      }
    }
  }
  if (!spec.url) {
    return checkTable(spec, spec);
  }
}

function checkTable({ items, series, header = {} }, spec) {
  // Session properties take precedence over the file header. A numeric field
  // may serve both as a category and as a continuous coordinate.
  const categories = spec.categoricalProperties ??
    header.categoricalProperties ?? header.metaDataProperties;
  const measures = spec.continuousProperties ??
    header.continuousProperties ?? header.dataProperties;
  const dataset = new Dataset({
    data: items,
    url: spec.url,
    categoricalProperties: categories?.slice(),
    continuousProperties: measures?.slice(),
    autoDetectProperties: false,
  });
  if (!categories?.length && !measures?.length) {
    dataset.autoDetect();
    // IDs can mix numbers and strings. They have their own filter dimension.
    for (const key of ["categoricalProperties", "continuousProperties"]) {
      dataset[key] = dataset[key].filter(name => name !== "itemId");
    }
  }
  const ids = checkItemIds(items, "dataset.items");
  for (const [i, row] of items.entries()) {
    for (const name of dataset.categoricalProperties) {
      if (!Object.hasOwn(row, name)) {
        throw new TypeError(`Missing category at dataset.items[${i}].${name}.`);
      }
      // Crossfilter groups equal numeric and string keys together.
      if (typeof row[name] !== typeof items[0][name]) {
        throw new TypeError(`Mixed category types at dataset.items[${i}].${name}.`);
      }
    }
    for (const name of dataset.continuousProperties) {
      if (!Number.isFinite(row[name])) {
        throw new TypeError(`Expected a finite number at dataset.items[${i}].${name}.`);
      }
    }
  }
  if (series !== undefined) {
    getPlotDefinition("LineSeries").validate({ data: { series }, layout: {} });
    // A subset of cases may have profiles. Each profile needs its own case.
    for (const [i, profile] of series.entries()) {
      if (!ids.has(profile.itemId)) {
        throw new TypeError(`Unknown itemId at dataset.series[${i}].itemId.`);
      }
    }
  }
  return dataset;
}

export function validateDatasetSpec(spec) {
  checkJson(spec, "dataset");
  checkSchema(spec, datasetSchema, "dataset");
  checkDataset(spec);
  return spec;
}

function readTable(asset) {
  const table = typeof asset === "string" ? JSON.parse(asset) : asset;
  checkJson(table, "dataset");
  if (Array.isArray(table)) {
    return { items: table };
  }
  if (table && Object.hasOwn(table, "data")) {
    checkFields(table, ["header", "data"], "dataset");
    if (table.header !== undefined) {
      const fields = [
        "categoricalProperties", "continuousProperties", "metaDataProperties", "dataProperties",
      ];
      checkFields(table.header, fields, "dataset.header");
      for (const [key, names] of Object.entries(table.header)) {
        checkSchema(names, propertyList, "dataset.header." + key);
      }
    }
    return { items: table.data, header: table.header };
  }
  checkFields(table, ["items", "series"], "dataset");
  return table;
}

export async function prepareDataset(spec, { readAsset, signal } = {}) {
  signal?.throwIfAborted();
  checkJson(spec, "dataset");
  checkSchema(spec, datasetSchema, "dataset");
  const saved = structuredClone(spec);
  return resolveDataset(saved, checkDataset(saved), { readAsset, signal });
}

// Inline data has already passed the session schema and population checks.
// Only an external file needs a second structural check.
export async function resolveDataset(saved, dataset, { readAsset, signal }) {
  signal?.throwIfAborted();
  let table = saved;
  if (saved.url) {
    if (typeof readAsset !== "function") {
      throw new TypeError("A dataset URL requires readAsset(url, signal).");
    }
    const asset = await readAsset(saved.url, signal);
    signal?.throwIfAborted();
    table = readTable(asset);
    checkSchema(table.items, rows, "dataset.items");
    if (table.series !== undefined) {
      checkSchema(table.series, lineData.properties.series, "dataset.series");
    }
    dataset = checkTable(table, saved);
  }

  dataset.id = saved.id;
  dataset.data = structuredClone(table.items);
  dataset.header = structuredClone(table.header ?? null);
  dataset.series = structuredClone(table.series);
  dataset.sources = structuredClone(saved.sources ?? []);
  dataset.spec = saved;
  dataset.applyOptions();
  return dataset;
}
