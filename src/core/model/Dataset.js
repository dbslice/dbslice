// Prepare metadata rows for plots and linked filters.
//
// Dataset owns its schema, case checks and live table. Session declarations
// retain their source references while hosts control external reads.

import { deepCompareStrict } from "@cfworker/json-schema";
import * as d3 from "d3v7";
import { checkFields, checkJson, checkSchema } from "./checkJson.js";
import { category, checkItemIds, itemId, nonblank, seriesSchema } from "./dataSchema.js";
import { Filter } from "./Filter.js";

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

function headerProperties(header = {}) {
  return {
    categorical: header.categoricalProperties ?? header.metaDataProperties,
    continuous: header.continuousProperties ?? header.dataProperties,
  };
}

function inferProperties(row) {
  const categorical = [];
  const continuous = [];
  for (const [name, value] of Object.entries(row)) {
    if (typeof value === "string") {
      categorical.push(name);
    }
    if (typeof value === "number") {
      continuous.push(name);
    }
  }
  return { categorical, continuous };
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

// Prefer declared columns, then the file header, then the first row.
function tableProperties(spec, { items, header } = spec) {
  const fields = headerProperties(header);
  const categorical = spec.categoricalProperties ?? fields.categorical ?? [];
  const continuous = spec.continuousProperties ?? fields.continuous ?? [];
  if (categorical.length || continuous.length) {
    return { categorical, continuous };
  }
  // IDs may mix numbers and strings and have their own filter dimension.
  const { itemId, ...values } = items[0];
  return inferProperties(values);
}

function checkTable({ items, series }, { categorical, continuous }) {
  const ids = checkItemIds(items, "dataset.items");
  for (const [i, row] of items.entries()) {
    for (const name of categorical) {
      if (!Object.hasOwn(row, name)) {
        throw new TypeError(`Missing category at dataset.items[${i}].${name}.`);
      }
      // Crossfilter groups equal numeric and string keys together.
      if (typeof row[name] !== typeof items[0][name]) {
        throw new TypeError(`Mixed category types at dataset.items[${i}].${name}.`);
      }
    }
    for (const name of continuous) {
      if (!Number.isFinite(row[name])) {
        throw new TypeError(`Expected a finite number at dataset.items[${i}].${name}.`);
      }
    }
  }
  if (series !== undefined) {
    checkItemIds(series, "data.series");
    // A subset of cases may have profiles. Each profile needs its own case.
    for (const [i, profile] of series.entries()) {
      if (!ids.has(profile.itemId)) {
        throw new TypeError(`Unknown itemId at dataset.series[${i}].itemId.`);
      }
    }
  }
}

function setTable(dataset, { items, series, header }, { categorical, continuous }) {
  dataset.categoricalProperties = categorical.slice();
  dataset.continuousProperties = continuous.slice();
  dataset.header = structuredClone(header ?? null);
  dataset.data = structuredClone(items);
  dataset.series = structuredClone(series);
  dataset.applyOptions();
}

class Dataset {
  static schema = {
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
      series: seriesSchema,
      categoricalProperties: propertyList,
      continuousProperties: propertyList,
      sources: { type: "array", items: source },
    },
  };

  static fromSpec(spec) {
    checkJson(spec, "dataset");
    checkSchema(spec, Dataset.schema, "dataset");
    Dataset.checkSpec(spec);
    return Dataset.fromCheckedSpec(structuredClone(spec));
  }

  /** Check relationships in a schema-checked declaration without building a live table. */
  static checkSpec(spec) {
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
    if (spec.items) {
      checkTable(spec, tableProperties(spec));
    }
  }

  /** Take ownership of a checked, detached declaration. A URL needs a later host read. */
  static fromCheckedSpec(spec) {
    const dataset = new Dataset({ url: spec.url, autoDetectProperties: false });
    dataset.id = spec.id;
    dataset.spec = spec;
    dataset.sources = structuredClone(spec.sources ?? []);
    if (spec.items) {
      setTable(dataset, spec, tableProperties(spec));
    }
    return dataset;
  }

  constructor(options) {
    if (!options) {
      options = {};
    }

    this.name = options.name || "dataset";
    this.url = options.url;
    this.csv = options.csv ?? false;
    this.data = options.data ?? null;

    this.metaDataFilter = options.metaDataFilter ?? false;
    this.metaDataFilterKey = options.metaDataFilterKey ?? null;
    this.metaDataFilterValue = options.metaDataFilterValue ?? null;
    this.categoricalProperties = options.categoricalProperties ?? [];
    this.continuousProperties = options.continuousProperties ?? [];
    this.generateItemIds = options.generateItemIds ?? false;
    this.setLabelstoItemIds = options.setLabelstoItemIds ?? false;
    this.autoDetectProperties = options.autoDetectProperties ?? true;

    // Sessions can supply the field list directly or alongside a generation flag.
    if (Array.isArray(options.generateLabelsFromMetaData)) {
      this.labelFields = options.generateLabelsFromMetaData;
    } else {
      this.labelFields = Array.isArray(options.labelFields) ? options.labelFields : null;
    }
    this.generateLabelsFromMetaData = !!options.generateLabelsFromMetaData || !!this.labelFields;

    this.discardRowsWithUndefinedValues = options.discardRowsWithUndefinedValues ?? false;
    this.itemIdRoot = options.itemIdRoot ?? "item";
    this.itemIdFormat = options.itemIdFormat ?? "04";
    this.availablePlots = options.availablePlots ?? [];
    this.header = null;
  }

  /** Resolve a declared URL through the host, keeping the reference for export. */
  async load({ readAsset, signal } = {}) {
    signal?.throwIfAborted();
    if (this.data) {
      return this;
    }
    if (!this.spec?.url || typeof readAsset !== "function") {
      throw new TypeError("A dataset URL requires readAsset(url, signal).");
    }
    const asset = await readAsset(this.spec.url, signal);
    signal?.throwIfAborted();
    const table = readTable(asset);
    checkSchema(table.items, rows, "dataset.items");
    if (table.series !== undefined) {
      checkSchema(table.series, seriesSchema, "dataset.series");
    }
    const properties = tableProperties(this.spec, table);
    checkTable(table, properties);
    setTable(this, table, properties);
    return this;
  }

  matchesSpec(spec) {
    return deepCompareStrict(this.spec, spec);
  }

  toSpec() {
    if (this.spec) {
      return structuredClone(this.spec);
    }
    const { id, data, series, categoricalProperties, continuousProperties } = this;
    const spec = { id, items: data, categoricalProperties, continuousProperties };
    if (series) {
      spec.series = series;
    }
    return structuredClone(spec);
  }

  applyOptions() {
    if (!this.data) {
      return;
    }

    // The retained rows determine the property types, generated IDs and bounds.
    if (this.metaDataFilter) {
      this.filterRaw();
    }
    if (
      this.autoDetectProperties &&
      this.categoricalProperties.length === 0 &&
      this.continuousProperties.length === 0
    ) {
      this.autoDetect();
    }

    if (this.generateItemIds) {
      this.generateIds();
    }
    if (this.setLabelstoItemIds) {
      this.setLabelstoIds();
    }
    if (this.generateLabelsFromMetaData && this.labelFields) {
      this.generateLabelsFromData();
    }

    this.getUniqueValuesAndExtents();
  }

  async fetchData() {
    const discardRowsWithUndefinedValues = this.discardRowsWithUndefinedValues;
    if (!this.csv) {
      const response = await fetch(this.url);
      if (!response.ok) {
        throw new Error(`Failed to fetch dataset: ${response.status} ${response.statusText}`);
      }

      // JSON may be an array of rows or a data object with a property header.
      const metadata = await response.json();
      this.header = metadata.header || null;
      if (this.header) {
        const { categorical, continuous } = headerProperties(this.header);
        if (categorical?.length) {
          this.categoricalProperties = [...categorical];
        }
        if (continuous?.length) {
          this.continuousProperties = [...continuous];
        }
      }
      this.data = metadata.data || metadata;
    } else {
      const rows = await d3.csv(this.url, parseCsvRow);
      this.data = rows;
    }
    this.applyOptions();

    function parseCsvRow(row) {
      if (discardRowsWithUndefinedValues && Object.values(row).includes(undefined)) {
        return;
      }
      return d3.autoType(row);
    }
  }

  filterRaw() {
    this.data = this.data.filter((row) => row[this.metaDataFilterKey] == this.metaDataFilterValue);
  }

  /** Infer property types from the first retained row, before generating IDs or labels. */
  autoDetect() {
    const { categorical, continuous } = inferProperties(this.data[0]);
    this.categoricalProperties.push(...categorical);
    this.continuousProperties.push(...continuous);
  }

  generateIds() {
    const formatIndex = d3.format(this.itemIdFormat);
    this.data.forEach((row, index) => {
      const itemId = this.itemIdRoot + formatIndex(index);
      this.data[index] = { ...row, itemId };
    });
  }

  setLabelstoIds() {
    this.data.forEach((row, index) => {
      this.data[index] = { ...row, label: row.itemId };
    });
  }

  generateLabelsFromData() {
    const fields = this.labelFields || [];
    if (!fields.length) {
      return;
    }

    this.data.forEach((row, index) => {
      let label = "";
      fields.forEach((field) => {
        label += `${row[field]}; `;
      });
      label = label.slice(0, -2);
      this.data[index] = { ...row, label };
    });
  }

  getUniqueValuesAndExtents() {
    this.categoricalUniqueValues = Object.fromEntries(this.categoricalProperties.map(property => {
      const values = this.data.map(row => row[property]);
      return [property, Array.from(new Set(values))];
    }));
    this.continuousExtents = Object.fromEntries(this.continuousProperties.map(property =>
      [property, d3.extent(this.data, row => row[property])]
    ));
  }

  createFilter(options) {
    options = options || {};
    options.data = this.data;
    options.categoricalProperties = this.categoricalProperties;
    options.continuousProperties = this.continuousProperties;
    options.categoricalUniqueValues = this.categoricalUniqueValues;
    options.continuousExtents = this.continuousExtents;
    options.allItemIds = this.data.map((row) => row.itemId);

    const filter = new Filter(options);
    filter.datasetId = this.id;
    return filter;
  }
}

export { Dataset };
