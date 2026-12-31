// Prepare a session before publishing its boards and resources to a Context.
//
// loadSession creates ordinary boards without mounting them. The host supplies
// the asset reader and places each board with board.make(element).

import { deepCompareStrict } from "@cfworker/json-schema";
import { Board, arrangeGrid } from "../Board.js";
import { createSessionBox } from "./createSessionBox.js";
import { SessionAssets } from "./sessionAssets.js";
import { resolveDataset } from "./sessionDataset.js";
import { SessionSelections } from "./sessionSelections.js";
import { parseSession } from "./sessionSpec.js";

function checkRegistration(context, session) {
  if (context.webgl.disposed) {
    throw new Error("The WebGL manager has been disposed.");
  }
  for (const { id } of session.boards) {
    if (context.boards.some(board => board.specId === id)) {
      throw new Error(`Duplicate board ID "${id}".`);
    }
  }
  for (const spec of session.datasets) {
    const existing = context.getDataset(spec.id);
    if (existing && !deepCompareStrict(existing.spec, spec)) {
      throw new Error(`Conflicting dataset "${spec.id}".`);
    }
  }
  for (const { id, datasetId } of session.filters) {
    const existing = context.getFilter(id);
    if (existing && existing.datasetId !== datasetId) {
      throw new Error(`Filter "${id}" already belongs to dataset "${existing.datasetId}".`);
    }
  }
}

function prepareBoard(spec, boxes, assets, embedded) {
  const placed = boxes.filter(box => box.spec.position?.x !== undefined);
  const automatic = boxes.filter(box => box.spec.position?.x === undefined);
  let right = 0;
  let bottom = 0;
  for (const box of placed) {
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  const width = spec.position?.width ?? Math.max(960, right);
  if (automatic.length) {
    const top = placed.length ? bottom + (spec.layout?.gap ?? 16) : 0;
    bottom = arrangeGrid(automatic, width, spec.layout, top);
  }
  const height = spec.position?.height ?? (bottom || 320);
  const board = new Board({ width, height, boxes, embedded, layout: spec.layout });
  board.specId = spec.id;
  board.specPosition = spec.position;
  board.specLayout = spec.layout;
  board.sessionAssets = assets;
  board.showPlotGroupModalOnStart = false;
  return board;
}

export async function loadSession(context, input, { readAsset, signal, embedded = false } = {}) {
  const lifetime = context._lifetime.signal;
  signal = signal ? AbortSignal.any([lifetime, signal]) : lifetime;
  signal.throwIfAborted();
  const { session, tables } = parseSession(input, context);
  checkRegistration(context, session);
  const datasets = new Map(context.metaData.datasets.map(entry => [entry.id, entry]));
  const filters = new Map(context.metaData.filters.map(entry => [entry.id, entry]));
  const selections = new SessionSelections();
  const resources = { datasets, filters, selections };
  const prepared = [];
  const boards = [];
  try {
    for (const spec of session.datasets) {
      if (!datasets.has(spec.id)) {
        const dataset = await resolveDataset(spec, tables.get(spec.id), { readAsset, signal });
        datasets.set(spec.id, dataset);
      }
    }
    for (const { id, datasetId, state = [] } of session.filters) {
      if (!filters.has(id)) {
        const filter = datasets.get(datasetId).createFilter();
        filter.id = id;
        filters.set(id, filter);
      }
      for (const selection of state) {
        selections.collect(filters.get(id), selection.property, selection);
      }
    }
    for (const spec of session.boards) {
      const assets = new SessionAssets({ readAsset, signal });
      const boxes = [];
      prepared.push({ spec, boxes, assets });
      for (const plot of spec.plots) {
        boxes.push(await createSessionBox(plot, resources, assets));
      }
    }

    // A different section may have finished loading while we waited for files.
    signal.throwIfAborted();
    checkRegistration(context, session);
    for (const [id, entry] of datasets) {
      if (context.getDataset(id) && context.getDataset(id) !== entry) {
        throw new Error(`Dataset "${id}" was registered during loading.`);
      }
    }
    for (const [id, entry] of filters) {
      if (context.getFilter(id) && context.getFilter(id) !== entry) {
        throw new Error(`Filter "${id}" was registered during loading.`);
      }
    }
    // Board construction starts its scheduler. Wait until all reads succeed.
    for (const { spec, boxes, assets } of prepared) {
      boards.push(prepareBoard(spec, boxes, assets, embedded));
    }
  } catch (error) {
    for (const { assets } of prepared) {
      assets.dispose();
    }
    for (const board of boards) {
      board.sharedState.services.scheduler.stop();
    }
    throw error;
  }

  for (const { id } of session.datasets) {
    context.addDataset(datasets.get(id), id);
  }
  for (const { id } of session.filters) {
    context.addFilter(filters.get(id), id);
  }
  for (const dimension of session.dimensions) {
    if (!context.sharedState.state.dimensions.some(entry => entry.name === dimension.name)) {
      context.createDimension(dimension);
    }
  }
  selections.apply();
  for (const board of boards) {
    context.addBoard(board);
    for (const box of board.getAllBoxes) {
      box.initialPosition = { ...box.untransformed };
    }
  }
  return boards;
}
