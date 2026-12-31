// Read a complete session or collect the declarations from a document.
//
// readSessionSpec returns a detached session. Collect resources before resolving
// references so an editor can render sections in any order. No files are read.

import { getPlotDefinition } from "../../plot/getComponentFromType.js";
import { checkFields, checkJson, checkSchema } from "../model/checkJson.js";
import { Dataset } from "../model/Dataset.js";
import { Filter } from "../model/Filter.js";
import { sessionSchema } from "./sessionSchema.js";

const resources = ["datasets", "filters", "dimensions"];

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
    for (const key of resources) {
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

function uniqueIds(entries, kind, field = "id") {
  const ids = new Set();
  for (const entry of entries) {
    const id = entry[field];
    if (ids.has(id)) {
      throw new TypeError(`Duplicate ${kind} ID "${id}".`);
    }
    ids.add(id);
  }
  return ids;
}

function checkPlot(plot, hasFilter, path) {
  const { type, position, ...inputs } = plot;
  const { data, layout, plots = [], ctrl } = inputs;
  for (const id of [data?.filterId, layout?.filterId]) {
    if (id !== undefined && !hasFilter(id)) {
      throw new TypeError(`Unknown filter "${id}" at ${path}.`);
    }
  }
  try {
    getPlotDefinition(type).prepareInputs?.(inputs);
  } catch (error) {
    throw new TypeError(`${path} (${type}) — ${error.message}`);
  }
  if (ctrl) {
    checkPlot(ctrl, hasFilter, path + ".ctrl");
  }
  for (const [i, child] of plots.entries()) {
    checkPlot(child, hasFilter, `${path}.plots[${i}]`);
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

// Both readers and writers supply normalised JSON. Saving must resolve all
// references within the saved declaration, even when the context has more data.
export function checkSession(session, lookups) {
  checkSchema(session, sessionSchema, "session");

  const datasets = uniqueIds(session.datasets, "dataset");
  const filters = uniqueIds(session.filters, "filter");
  uniqueIds(session.dimensions, "dimension", "name");
  uniqueIds(session.boards, "board");
  for (const dataset of session.datasets) {
    Dataset.checkSpec(dataset);
  }
  for (const filter of session.filters) {
    if (!datasets.has(filter.datasetId) && !lookups?.getDataset(filter.datasetId)) {
      throw new TypeError(`Unknown dataset "${filter.datasetId}" for filter "${filter.id}".`);
    }
    Filter.checkState(filter.state);
  }
  const hasFilter = id => filters.has(id) || lookups?.getFilter(id) !== undefined;
  for (const board of session.boards) {
    for (const [i, plot] of board.plots.entries()) {
      checkPlot(plot, hasFilter, `Board "${board.id}".plots[${i}]`);
    }
  }
}
