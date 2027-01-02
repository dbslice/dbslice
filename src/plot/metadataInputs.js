// Prepare metadata plots against a named population or a private table.
//
// Each definition specifies its required dimensions and any extra row checks.
// A colour key needs values but does not require a filter dimension.

import { rollups } from "d3v7";
import { Dataset } from "../core/model/Dataset.js";
import { axisMargins } from "./rendering/svgAxes.js";
import { validateFormats, validateRows } from "./plotSchema.js";

// A continuous field can hold one property or a list of inputs.
function selectedColumns(data, fields) {
  const columns = { continuous: [] };
  for (const [field, role] of Object.entries(fields)) {
    const value = data[field];
    if (value === undefined) {
      continue;
    }
    if (role === "continuous") {
      columns.continuous = columns.continuous.concat(value);
    } else {
      columns[role] = value;
    }
  }
  return columns;
}

function missingDimension(filter, { continuous, categorical }) {
  for (const name of continuous) {
    if (!filter.continuousProperties.includes(name)) {
      return `continuous property "${name}"`;
    }
  }
  if (categorical && !filter.categoricalProperties.includes(categorical)) {
    return `categorical property "${categorical}"`;
  }
}

export function canBindMetadata(plot, filter, fields) {
  return !!plot.fetchData || !missingDimension(filter, selectedColumns(plot.data, fields));
}

export function prepareMetadata(inputs, resources, fields, checkItems) {
  const { data, layout = {} } = inputs;
  const columns = selectedColumns(data, fields);
  const { continuous, categorical, colour } = columns;
  const { filterId } = data;
  let items = data.items;
  let filter;
  validateFormats(layout);
  if (resources && !items) {
    filter = resources.getFilter(filterId);
    if (!filter) {
      throw new TypeError(`Unknown filter "${filterId}".`);
    }
    items = resources.getDataset(filter.datasetId)?.data;
    if (!items) {
      throw new TypeError(`Missing dataset for filter "${filterId}".`);
    }
  }
  if (items) {
    validateRows(items, continuous, categorical ?? colour, layout);
    checkItems?.(items, continuous);
  }
  if (!resources) {
    return inputs;
  }

  if (filter) {
    const missing = missingDimension(filter, columns);
    if (missing) {
      throw new TypeError(`Expected a ${missing} on filter "${filterId}".`);
    }
    return { ...inputs, filter };
  }

  // Only the plotted fields need dimensions. Other fields can be sparse.
  const dataset = new Dataset({
    data: items,
    autoDetectProperties: false,
    continuousProperties: [...new Set(continuous)],
    categoricalProperties: categorical ? [categorical] : [],
  });
  dataset.applyOptions();
  const inlineFilter = dataset.createFilter();
  return { ...inputs, filter: inlineFilter, inlineFilter };
}

export function prepareCategories(inputs, resources, fields) {
  const { property } = inputs.data;
  return prepareMetadata(inputs, resources, fields, items => {
    if (!inputs.state?.selectedKeys?.length) {
      return;
    }
    const keys = new Set(items.map(row => row[property]));
    for (const [i, key] of inputs.state.selectedKeys.entries()) {
      if (!keys.has(key)) {
        throw new TypeError(`Unknown category at state.selectedKeys[${i}].`);
      }
    }
  });
}

export function categorySelection({ data, state }) {
  if (state?.selectedKeys) {
    return { property: data.property, selectedKeys: state.selectedKeys };
  }
}

/** A component constructed directly can have opening state without a session. */
export function restoreCategories(plot) {
  const selection = categorySelection(plot.spec);
  if (plot.filter && selection &&
    plot.filter.getSelection(selection.property, "selectedKeys") === undefined) {
    const restore = plot.filter.prepareState([selection]);
    restore();
  }
}

/** Counts ignore this dimension's own selection but include every other constraint. */
export function categoryGroup(plot, dimension) {
  if (plot.filter !== plot.inlineFilter || !plot.data.items) {
    return dimension.group();
  }
  // A private filter has no other constraints. Count once by typed key because
  // Crossfilter groups the number 7 with the string "7".
  const { items, property } = plot.data;
  const counts = rollups(items, rows => rows.length, row => row[property]);
  const categories = counts.map(([key, value]) => ({ key, value }));
  return { all: () => categories };
}

/** Unlike counts, highlights include this dimension's constraint. */
export function highlightedCategories(dimension, property, ids) {
  const highlighted = new Set(ids);
  const keys = new Set();
  if (highlighted.size) {
    for (const row of dimension.top(Infinity)) {
      if (highlighted.has(row.itemId)) {
        keys.add(row[property]);
      }
    }
  }
  return keys;
}

export function metadataOptions(type, options) {
  const { data, layout, state } = options;
  const spec = options.spec ?? { type, data };
  if (!options.spec && layout) {
    spec.layout = layout;
  }
  if (!options.spec && state) {
    spec.state = state;
  }
  return { ...options, spec, layout: { ...layout } };
}

export function metadataChartOptions(type, options, defaults = {}) {
  const inputs = metadataOptions(type, options);
  const margin = axisMargins({ ...defaults.margin, ...inputs.layout.margin });
  inputs.layout = { ...defaults, ...inputs.layout, margin };
  return inputs;
}

export function metadataSpec(plot, key) {
  const spec = plot.filteredSpec(plot.data);
  // Keep requested margins separate from the space added for axes.
  const { margin, icons, highlightItems, ...layout } = plot.layout;
  if (spec.layout?.margin) {
    layout.margin = spec.layout.margin;
  }
  if (spec.layout?.icons || icons.length) {
    layout.icons = icons;
  }
  if (spec.layout?.highlightItems !== undefined || highlightItems === false) {
    layout.highlightItems = highlightItems;
  }
  if (spec.layout || Object.keys(layout).length) {
    spec.layout = structuredClone(layout);
  }
  if (key && plot.filter) {
    const original = plot.spec.data;
    const current = plot.filter.getSelection(plot.data.property, key);
    if (current !== undefined) {
      spec.state = { [key]: current };
    } else if (plot.filter.id !== original?.filterId || plot.data.property !== original?.property) {
      delete spec.state;
    }
  }
  return spec;
}
