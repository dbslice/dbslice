// Build ordinary, unmounted boards. Only Context can publish them.
//
// Resolve new declarations before the first read. If another load claims
// an ID while we wait, Context must reject our additions as a unit.

import { Board } from "../Board.js";
import { Dataset } from "../model/Dataset.js";
import { BoardAssets } from "../services/BoardAssets.js";
import { createSessionBox } from "./createSessionBox.js";

export async function prepareSession(session, lookups, options) {
  const datasets = new Map();
  const filters = new Map();
  const resources = {
    getDataset: id => datasets.get(id) ?? lookups.getDataset(id),
    getFilter: id => filters.get(id) ?? lookups.getFilter(id),
  };

  for (const spec of session.datasets) {
    const existing = lookups.getDataset(spec.id);
    if (!existing) {
      datasets.set(spec.id, Dataset.fromCheckedSpec(spec));
    } else if (!existing.matchesSpec(spec)) {
      throw new Error(`Conflicting dataset "${spec.id}".`);
    }
  }
  const newFilters = session.filters.filter(({ id, datasetId }) =>
    !lookups.getFilter(id, datasetId)
  );
  for (const dataset of datasets.values()) {
    await dataset.load(options);
  }
  options.signal.throwIfAborted();
  for (const { id, datasetId } of newFilters) {
    const filter = resources.getDataset(datasetId).createFilter();
    filter.id = id;
    filters.set(id, filter);
  }

  // Check declarations on filters and controls together, including private filters.
  const selections = new Map();
  for (const { id, state } of session.filters) {
    if (state) {
      selections.set(resources.getFilter(id), state.slice());
    }
  }
  function collectSelection(filter, selection) {
    if (!selections.has(filter)) {
      selections.set(filter, []);
    }
    selections.get(filter).push(selection);
  }

  const boards = [];
  let assets;
  try {
    for (const spec of session.boards) {
      assets = new BoardAssets(options);
      const boardResources = { ...resources, readAsset: assets.read, signal: assets.signal };
      const boxes = [];
      for (const plot of spec.plots) {
        boxes.push(await createSessionBox(plot, boardResources, collectSelection));
      }
      boards.push(Board.fromSpec(spec, boxes, { assets, embedded: options.embedded }));
      assets = undefined; // The board now owns these reads.
    }
    options.signal.throwIfAborted();
    const restorations = Array.from(selections, ([filter, state]) => filter.prepareState(state));
    return { datasets, filters, dimensions: session.dimensions, boards, restorations };
  } catch (error) {
    assets?.dispose();
    for (const board of boards) {
      board.remove();
    }
    throw error;
  }
}
