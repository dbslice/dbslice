// Read a single file or resolve a named result within its dataset.
//
// sourceData builds a plot binding. lookupSource checks its catalogue references.
// Source reads the caller's current selection without owning subscriptions.
// The host supplies file access.

import { sourceTransform } from "../../filters/getDataFilterFunc.js";
import { checkJson, checkSchema } from "./checkJson.js";
import { readItems } from "./fetchPlotData.js";
import {
  checkItemIds, itemIds as itemIdsSchema, nonblank, propertyName, seriesSchema,
} from "./dataSchema.js";

const dimension = {
  type: "object",
  required: ["min", "max", "step"],
  additionalProperties: false,
  properties: {
    min: { type: "number" },
    max: { type: "number" },
    step: { type: "number", exclusiveMinimum: 0 },
    offset: { type: "number" },
    multiplier: { type: "number", not: { const: 0 } },
  },
};
const sourceSchema = {
  type: "object",
  required: ["id", "type"],
  additionalProperties: false,
  description: "Supply one of url, urlTemplate, data or derivedDataName.",
  oneOf: ["url", "urlTemplate", "data", "derivedDataName"].map(key => ({ required: [key] })),
  if: { anyOf: [{ required: ["data"] }, { required: ["derivedDataName"] }] },
  then: { properties: { type: { const: "lineSeries" }, dimensions: false } },
  properties: {
    id: nonblank,
    title: nonblank,
    type: { enum: ["lineSeries", "triMesh", "gltf", "tiles"] },
    url: nonblank,
    urlTemplate: nonblank,
    data: {
      type: "object",
      required: ["series"],
      additionalProperties: false,
      properties: { series: seriesSchema },
    },
    derivedDataName: nonblank,
    updateDuringBrushing: { type: "boolean" },
    transform: nonblank,
    config: { type: "object" },
    dimensions: { type: "object", propertyNames: propertyName, additionalProperties: dimension },
  },
};

export function checkSourceItems(dataset, ids) {
  checkSchema(ids, itemIdsSchema, "data.itemIds");
  const rows = dataset.items ?? dataset.data;
  if (!rows || !ids.length) {
    return;
  }
  const population = new Set(rows.map(row => row.itemId));
  for (const id of ids) {
    if (!population.has(id)) {
      throw new TypeError(`Unknown itemId "${id}" on dataset "${dataset.id}".`);
    }
  }
}

/**
 * Check references before loading the dataset. For a group template the parent
 * supplies the selection and the child supplies the source and dimension bindings.
 */
export function lookupSource(binding, resources, selection = binding) {
  const { sourceId } = binding;
  const { filterId, datasetId, itemId, itemIds } = selection;
  const filter = filterId && resources.getFilter(filterId);
  if (filterId && !filter) {
    throw new TypeError(`Unknown filter "${filterId}".`);
  }

  const id = filter?.datasetId ?? datasetId;
  const dataset = resources.getDataset(id);
  if (!dataset) {
    throw new TypeError(`Unknown dataset "${id}" for source "${sourceId}".`);
  }
  const source = dataset.sources?.find(entry => entry.id === sourceId);
  if (!source) {
    throw new TypeError(`Unknown source "${sourceId}" on dataset "${id}".`);
  }
  if (source.url) {
    throw new TypeError(`Use data.url for a single file. Source "${sourceId}" needs per-case data.`);
  }

  if (itemIds || itemId != null) {
    checkSourceItems(dataset, itemIds ?? [itemId]);
  }
  checkDimensions(source, binding.dimensions, resources);
  return { dataset, source };
}

// A local dimension must occur in the template and have exactly one binding.
// Only string bindings refer to shared state. A fixed value can be zero.
function checkDimensions(source, bindings = {}, resources) {
  if (source.url?.includes("${")) {
    throw new TypeError(`Source "${source.id}" needs a urlTemplate for placeholders.`);
  }
  if (source.urlTemplate) {
    checkTemplate(source);
  }
  const declared = source.dimensions ?? {};
  for (const name of Object.keys(bindings)) {
    if (!Object.hasOwn(declared, name)) {
      throw new TypeError(`Unknown dimension "${name}" on source "${source.id}".`);
    }
  }
  for (const name of Object.keys(declared)) {
    if (!Object.hasOwn(bindings, name)) {
      throw new TypeError(`Missing binding for dimension "${name}" on source "${source.id}".`);
    }
    const binding = bindings[name];
    if (typeof binding !== "string" && !Number.isFinite(binding)) {
      throw new TypeError(`Expected a live name or fixed number for dimension "${name}".`);
    }
    if (typeof binding === "string" && resources?.getDimension && !resources.getDimension(binding)) {
      throw new TypeError(`Unknown Context dimension "${binding}" for source "${source.id}".`);
    }
  }
}

function checkTemplate({ id, urlTemplate, dimensions = {} }) {
  const token = "${itemId}";
  if (!urlTemplate?.includes(token)) {
    throw new TypeError(`Source "${id}" requires a per-case urlTemplate containing ${token}.`);
  }
  const unused = new Set(Object.keys(dimensions));
  for (const part of urlTemplate.split("${").slice(1)) {
    const name = part.slice(0, part.indexOf("}"));
    if (!part.includes("}") || (name !== "itemId" && !Object.hasOwn(dimensions, name))) {
      throw new TypeError(`Unknown placeholder in source "${id}" urlTemplate.`);
    }
    if (name !== "itemId") {
      unused.delete(name);
    }
  }
  if (unused.size) {
    throw new TypeError(`Unused dimension "${[...unused][0]}" in source "${id}" urlTemplate.`);
  }
}

// Use 15 significant digits to discard floating-point noise at sample boundaries
// and halfway points such as 0.15 / 0.1. Keep exact integer indices intact.
function cleanDecimal(number) {
  return Number.isInteger(number) ? number : Number(number.toPrecision(15));
}

// Only complete steps from the first file sample are available.
function lastSampleIndex({ min, max, step }) {
  return Math.floor(cleanDecimal((max - min) / step));
}

function fileSample({ min, step }, index) {
  const sample = min + index * step;
  // A step that cancels the grid origin can leave a tiny residual in the filename.
  return Math.abs(sample) <= Math.abs(min) * Number.EPSILON ? 0 : cleanDecimal(sample);
}

/** A negative multiplier reverses the control limits but keeps the first file as default. */
export function sourceDimensionRange(axis) {
  const { multiplier = 1, offset = 0 } = axis;
  function physicalValue(index) {
    const scaled = cleanDecimal(fileSample(axis, index) / multiplier);
    return scaled === offset ? 0 : cleanDecimal(scaled - offset);
  }

  const value = physicalValue(0);
  const last = physicalValue(lastSampleIndex(axis));
  return {
    min: Math.min(value, last),
    max: Math.max(value, last),
    step: cleanDecimal(Math.abs(axis.step / multiplier)),
    value,
  };
}

/**
 * Build the data fields a plot needs before choosing its filter or cases.
 * Resident profiles need only a filter. A single URL carries its own transform.
 */
export function sourceData(source, dimensions) {
  if (!source) {
    return {};
  }
  if (source.url) {
    const data = { url: source.url };
    if (source.transform) {
      data.transform = source.transform;
    }
    if (source.config) {
      data.config = structuredClone(source.config);
    }
    return data;
  }

  const data = { sourceId: source.id };
  if (dimensions) {
    data.dimensions = { ...dimensions };
  } else if (Object.keys(source.dimensions ?? {}).length) {
    // Start at the first file sample, expressed in the plot's physical units.
    data.dimensions = {};
    for (const [name, axis] of Object.entries(source.dimensions)) {
      data.dimensions[name] = sourceDimensionRange(axis).value;
    }
  }
  return data;
}

/** Apply the offset in physical units, then find the nearest available file value. */
function sampleValue(value, axis) {
  const { min, step, offset = 0, multiplier = 1 } = axis;
  const fileValue = (value + offset) * multiplier;
  const fractionalIndex = cleanDecimal((fileValue - min) / step);

  // Half steps select the higher file index, even on a reversed axis.
  const index = Math.max(0, Math.min(lastSampleIndex(axis), Math.round(fractionalIndex)));
  return fileSample(axis, index);
}

export class Source {
  static schema = sourceSchema;

  static checkSpec(spec, path = "source") {
    if (spec.data && (spec.transform || spec.config)) {
      throw new TypeError(`Inline data at ${path} already contains resolved samples.`);
    }
    if (spec.type === "lineSeries" && !spec.data) {
      const transform = sourceTransform(spec);
      checkSchema(spec.config ?? {}, transform.config, path + ".config");
      if (spec.url && spec.config?.cProperty) {
        throw new TypeError(`A colour property at ${path} requires a dataset.`);
      }
    }
    for (const [name, { min, max, step }] of Object.entries(spec.dimensions ?? {})) {
      if (min > max) {
        throw new TypeError(`Expected min <= max at ${path}.dimensions.${name}.`);
      }
      if ((max - min) / step > Number.MAX_SAFE_INTEGER) {
        throw new TypeError(`Too many sample positions at ${path}.dimensions.${name}.`);
      }
    }
  }

  /** Check a registered result without creating a reader or requesting any files. */
  static checkBinding(spec, options) {
    const { dataset, dimensions = {}, loadData } = options;
    checkDimensions(spec, dimensions, options);
    if (loadData) {
      if (spec.transform || spec.config) {
        throw new TypeError(
          `Source "${spec.id}" uses its plot loader and cannot specify a transform or config.`
        );
      }
      return;
    }
    if (Object.keys(dimensions).length) {
      throw new TypeError(`Source "${spec.id}" needs a single-item loader for dimension bindings.`);
    }
    const property = spec.config?.cProperty;
    if (property && !dataset?.data?.every(row => Object.hasOwn(row, property))) {
      throw new TypeError(`Unknown colour property "${property}" for source "${spec.id}".`);
    }
  }

  /** A single file is local to the plot. A named source uses the selected dataset. */
  static resolve(binding, resources, expectedType, loadData) {
    if (binding.url) {
      // Use the URL for diagnostics. The plot supplies its item ID when it reads.
      const { itemId, ...file } = binding;
      const spec = { id: file.url, type: expectedType, ...file };
      return new Source(spec, { readAsset: resources.readAsset });
    }

    const { dataset, source } = lookupSource(binding, resources);
    if (expectedType && source.type !== expectedType) {
      throw new TypeError(`Expected a ${expectedType} source at "${source.id}", got "${source.type}".`);
    }
    if (!dataset.data) {
      throw new TypeError(`Missing table for source "${source.id}".`);
    }
    return new Source(source, {
      dataset,
      readAsset: resources.readAsset,
      dimensions: binding.dimensions,
      loadData,
    });
  }

  constructor(spec, options = {}) {
    const { dataset, readAsset, dimensions = {}, loadData } = options;
    // A session has already checked the catalogue and its case membership.
    if (!dataset?.spec || !dataset.sources?.includes(spec)) {
      checkJson(spec, "source");
      checkSchema(spec, Source.schema, "source");
      Source.checkSpec(spec);
      if (spec.data) {
        const ids = checkItemIds(spec.data.series, "source.data.series");
        if (dataset) {
          checkSourceItems(dataset, [...ids]);
        }
      }
    }

    Source.checkBinding(spec, options);
    this.id = spec.id;
    this.type = spec.type;
    this.dataset = dataset;
    this.perItem = !spec.url;
    this.updateDuringBrushing = spec.updateDuringBrushing ?? !spec.urlTemplate;

    if (spec.data) {
      this.data = spec.data;
      this.byId = new Map(spec.data.series.map(row => [row.itemId, row]));
      return;
    }

    if (!spec.derivedDataName) {
      if (typeof readAsset !== "function") {
        throw new TypeError(`Source "${spec.id}" requires a host readAsset function.`);
      }
      this.url = spec.url;
      this.urlTemplate = spec.urlTemplate;
      this.readAsset = readAsset;
    }

    if (loadData) {
      this.loadData = loadData;
      this.dimensions = spec.dimensions;
      this.bindings = { ...dimensions };
      this.dimensionNames = Object.values(dimensions).filter(value => typeof value === "string");
      return;
    }

    const transform = sourceTransform(spec);
    this.transform = transform.apply;
    this.multiplePerItem = transform.multiplePerItem;
    this.config = { ...spec.config };
    this.derivedDataName = spec.derivedDataName;
    this.input = transform.input;
  }

  /**
   * For inline and derived profiles, omitted IDs select all rows and [] selects none.
   * Per-case files require IDs. A single file has no selection to follow.
   */
  async read(query = {}) {
    const { itemIds, maxItems, derivedData, signal } = query;
    signal?.throwIfAborted();
    if (this.loadData) {
      return this.readItem(query);
    }
    if (this.url) {
      const payload = await this.readFile(this.url, signal);
      // As in a direct JavaScript request, an unlinked profile has local index zero.
      const itemsOnPlot = [query.itemId ?? 0];
      return this.transform([payload], { itemsOnPlot, config: this.config });
    }

    // Limit the selection before looking up samples. A missing profile still uses a slot.
    const ids = itemIds?.slice(0, maxItems);
    if (this.data) {
      if (!ids) {
        return this.data;
      }
      const series = selectRows(this.byId, ids);
      return { series };
    }

    if (this.derivedDataName) {
      if (!derivedData) {
        return null;
      }
      let rows = derivedData;
      if (ids) {
        const byId = new Map(derivedData.map(row => [row.itemId, row]));
        rows = selectRows(byId, ids);
      }
      return this.transform(rows, { config: this.config });
    }

    if (!ids) {
      throw new TypeError(`Source "${this.id}" needs itemIds.`);
    }
    const { payload, config } = await readItems({
      urlTemplate: this.urlTemplate,
      ids,
      dataset: this.dataset,
      config: this.config,
      encodeIds: true,
      read: url => this.readFile(url, signal),
    });
    return this.transform(payload, { itemsOnPlot: ids, config });
  }

  /**
   * A missing dimension returns null so the viewer can retry. An unchanged URL
   * returns __noUpdate so the viewer keeps its current model.
   */
  async readItem({ itemId, dimensions, signal, requestState = {} }) {
    if (itemId == null) {
      throw new TypeError(`Source "${this.id}" needs an itemId.`);
    }
    let url = this.urlTemplate.replaceAll("${itemId}", () => encodeURIComponent(itemId));
    for (const [name, binding] of Object.entries(this.bindings)) {
      const value = typeof binding === "number"
        ? binding
        : dimensions?.find(entry => entry.name === binding)?.state.value;
      if (!Number.isFinite(value)) {
        return null;
      }
      const sample = sampleValue(value, this.dimensions[name]);
      url = url.replaceAll("${" + name + "}", String(sample));
    }

    if (url === requestState.lastUrl) {
      return { __noUpdate: true };
    }

    // Each viewer keeps its own last successful request, even when sharing this source.
    const result = await this.loadData({ url }, this.readAsset, signal);
    signal?.throwIfAborted();
    requestState.lastUrl = url;
    return result;
  }

  async readFile(url, signal) {
    let value = await this.readAsset(url, signal);
    signal?.throwIfAborted();
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      value = new TextDecoder().decode(value);
    }
    return this.input === "json" && typeof value === "string" ? JSON.parse(value) : value;
  }
}

// Match IDs without coercion and keep the requested order, skipping missing profiles.
function selectRows(byId, ids) {
  const requested = ids.map(id => byId.get(id));
  return requested.filter(Boolean);
}
