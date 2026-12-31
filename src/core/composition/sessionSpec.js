// Read a complete session or collect the declarations from a document.
//
// readSessionSpec returns a detached session. Collect resources before resolving
// references so an editor can render sections in any order. No files are read.

import { getPlotDefinition } from "../../plot/getComponentFromType.js";
import { checkFields, checkJson, checkSchema } from "./checkJson.js";
import { checkDataset } from "./sessionDataset.js";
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

function checkPlot(plot, filters, path) {
  const { type, data = {}, layout = {}, state = {}, plots = [], ctrl } = plot;
  if (type === "PlotGroup") {
    const follows = data.filterId !== undefined;
    const pinned = data.itemIds !== undefined;
    if (ctrl && follows === pinned) {
      throw new TypeError(`${path}.ctrl needs one of data.filterId or data.itemIds on the group.`);
    }
    if (!ctrl && (follows || pinned)) {
      throw new TypeError(`${path} needs a ctrl template to select cases.`);
    }
    const placed = plots.filter(child => child.position?.x !== undefined);
    if (placed.length && (placed.length !== plots.length || ctrl)) {
      throw new TypeError(`${path} cannot mix fixed positions with automatically arranged children.`);
    }
    if (ctrl) {
      checkPlot(ctrl, filters, path + ".ctrl");
    }
    for (const [i, child] of plots.entries()) {
      checkPlot(child, filters, `${path}.plots[${i}]`);
    }
  }
  for (const id of [data.filterId, layout.filterId]) {
    if (id !== undefined && !filters.has(id)) {
      throw new TypeError(`Unknown filter "${id}" at ${path}.`);
    }
  }
  try {
    getPlotDefinition(type).validate?.({ data, layout, state });
  } catch (error) {
    throw new TypeError(`${path} (${type}) — ${error.message}`);
  }
}

export function readSessionSpec(input, context) {
  return parseSession(input, context).session;
}

export function parseSession(input, context) {
  const value = typeof input === "string" ? JSON.parse(input) : input;
  checkJson(value, "session");
  const session = collect(structuredClone(value));
  checkSchema(session, sessionSchema, "session");

  const datasets = uniqueIds(session.datasets, "dataset");
  const filters = uniqueIds(session.filters, "filter");
  uniqueIds(session.dimensions, "dimension", "name");
  uniqueIds(session.boards, "board");
  const tables = new Map(session.datasets.map(spec => [spec.id, checkDataset(spec)]));
  for (const filter of session.filters) {
    if (!datasets.has(filter.datasetId) && !context?.getDataset(filter.datasetId)) {
      throw new TypeError(`Unknown dataset "${filter.datasetId}" for filter "${filter.id}".`);
    }
    for (const { property, ...state } of filter.state ?? []) {
      const type = state.range ? "MetaDataHistogram" : "MetaDataBarChart";
      getPlotDefinition(type).validate({ data: { property }, layout: {}, state });
    }
  }
  for (const filter of context?.metaData.filters ?? []) {
    filters.add(filter.id);
  }
  for (const board of session.boards) {
    for (const [i, plot] of board.plots.entries()) {
      checkPlot(plot, filters, `Board "${board.id}".plots[${i}]`);
    }
  }
  return { session, tables };
}
