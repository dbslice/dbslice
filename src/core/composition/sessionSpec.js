// Read a complete session or collect the declarations from a document.
//
// readSessionSpec returns a detached session. Collect resources before resolving
// references so an editor can render sections in any order. No files are read.

import { getPlotDefinition } from "../../plot/getComponentFromType.js";
import { checkFields, checkJson, checkSchema } from "../model/checkJson.js";
import { Dataset } from "../model/Dataset.js";
import { Filter } from "../model/Filter.js";
import { checkSourceItems, lookupSource } from "../model/Source.js";
import { sessionSchema } from "./sessionSchema.js";

const resourceKeys = ["datasets", "filters", "dimensions"];

function collect(input) {
  const session = { version: 1, datasets: [], filters: [], dimensions: [], boards: [] };
  function collectBlock(block, board = false) {
    if (!block || typeof block !== "object" || Array.isArray(block)) {
      throw new TypeError("Expected a session, Context or Board object.");
    }
    const { type, version = 1, ...fields } = block;
    if (version !== 1) {
      throw new TypeError("Expected session version 1.");
    }
    if (type !== undefined && type !== "Board" && type !== "Context") {
      throw new TypeError(`Unknown block type "${type}".`);
    }
    for (const key of resourceKeys) {
      if (Object.hasOwn(fields, key)) {
        if (!Array.isArray(fields[key])) {
          throw new TypeError(`Expected an array at ${key}.`);
        }
        for (const entry of fields[key]) {
          session[key].push(entry);
        }
        delete fields[key];
      }
    }
    if (board || type === "Board") {
      if (type === "Context") {
        throw new TypeError("A Context cannot be nested in boards.");
      }
      session.boards.push(fields);
      return;
    }
    checkFields(fields, type === "Context" ? [] : ["boards"], "session");
    if (fields.boards !== undefined) {
      if (!Array.isArray(fields.boards)) {
        throw new TypeError("Expected an array at boards.");
      }
      for (const child of fields.boards) {
        collectBlock(child, true);
      }
    }
  }

  if (Array.isArray(input)) {
    for (const block of input) {
      if (block?.type !== "Board" && block?.type !== "Context") {
        throw new TypeError("Expected a Context or Board block.");
      }
      collectBlock(block);
    }
  } else {
    collectBlock(input);
  }
  return session;
}

function indexById(entries, kind, field = "id") {
  const ids = new Map();
  for (const entry of entries) {
    const id = entry[field];
    if (ids.has(id)) {
      throw new TypeError(`Duplicate ${kind} ID "${id}".`);
    }
    ids.set(id, entry);
  }
  return ids;
}

function checkPlot(plot, resources, path, parentData) {
  const { type, position, ...inputs } = plot;
  const { data, layout, plots = [], ctrl } = inputs;
  function checkFilter(id, datasetId) {
    if (!resources || id === undefined) {
      return;
    }
    const filter = resources.getFilter(id);
    if (!filter) {
      throw new TypeError(`Unknown filter "${id}" at ${path}.`);
    }
    if (datasetId !== undefined && filter.datasetId !== datasetId) {
      throw new TypeError(`Filter "${id}" does not belong to dataset "${datasetId}" at ${path}.`);
    }
  }
  checkFilter(data?.filterId ?? data?.followFilterId, data?.datasetId);
  checkFilter(layout?.filterId);

  try {
    if (resources && data?.sourceId) {
      lookupSource(data, resources, parentData);
    } else if (resources && data?.datasetId && !ctrl) {
      const dataset = resources.getDataset(data.datasetId);
      if (!dataset) {
        throw new TypeError(`Unknown dataset "${data.datasetId}".`);
      }
      if (data.itemIds) {
        checkSourceItems(dataset, data.itemIds);
      }
    }
    getPlotDefinition(type).prepareInputs?.(inputs);
  } catch (error) {
    throw new TypeError(`${path} (${type}) — ${error.message}`);
  }
  if (ctrl) {
    checkPlot(ctrl, resources, path + ".ctrl", data);
  }
  for (const [i, child] of plots.entries()) {
    checkPlot(child, resources, `${path}.plots[${i}]`);
  }
}

export function readSessionSpec(input, lookups) {
  const isText = typeof input === "string";
  const value = isText ? JSON.parse(input) : input;
  checkJson(value, "session");
  const session = collect(isText ? value : structuredClone(value));
  checkSession(session, lookups);
  return session;
}

/** Check one declaration before the host has discovered its neighbouring blocks. */
export function checkSessionBlock(block) {
  checkJson(block, "block");
  const session = collect([block]);
  checkSchema(session, sessionSchema, "session");
  checkPlots(session.boards);
}

/** Gather shared constraints even when the plot that declares them is off screen. */
export function filterSelections(boards) {
  const selections = new Map();
  function visit(plot) {
    const selection = getPlotDefinition(plot.type)?.filterSelection?.(plot);
    const filterId = plot.data?.filterId;
    if (filterId && selection) {
      if (!selections.has(filterId)) {
        selections.set(filterId, []);
      }
      selections.get(filterId).push(selection);
    }
    plot.plots?.forEach(visit);
  }
  for (const board of boards) {
    board.plots.forEach(visit);
  }
  return selections;
}

// Both readers and writers supply normalised JSON. Saving must resolve all
// references within the saved declaration, even when the context has more data.
export function checkSession(session, lookups) {
  checkSchema(session, sessionSchema, "session");

  const datasets = indexById(session.datasets, "dataset");
  const filters = indexById(session.filters, "filter");
  const dimensions = indexById(session.dimensions, "dimension", "name");
  indexById(session.boards, "board");
  const resources = {
    getDataset: id => datasets.get(id) ?? lookups?.getDataset(id),
    getFilter: id => filters.get(id) ?? lookups?.getFilter(id),
    getDimension: name => dimensions.get(name) ?? lookups?.getDimension?.(name),
  };
  for (const dataset of session.datasets) {
    Dataset.checkSpec(dataset);
  }
  for (const filter of session.filters) {
    if (!resources.getDataset(filter.datasetId)) {
      throw new TypeError(`Unknown dataset "${filter.datasetId}" for filter "${filter.id}".`);
    }
    Filter.checkState(filter.state);
  }
  checkPlots(session.boards, resources);
}

function checkPlots(boards, resources) {
  for (const board of boards) {
    for (const [i, plot] of board.plots.entries()) {
      checkPlot(plot, resources, `Board "${board.id}".plots[${i}]`);
    }
  }
}
