// Read the experimental Board fence. Only the host supplies board-box options,
// filter objects and asset URLs. Plot inputs still go through the figure reader.

import { validateFigure } from "../../src/figures/index.js";

function fields(value, names) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Expected a JSON object.");
  }
  for (const key of Object.keys(value)) {
    if (!names.includes(key)) {
      throw new TypeError("Unknown board field " + key + ".");
    }
  }
}

function name(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export function readBoard(board) {
  fields(board, ["type", "id", "version", "data", "plots"]);
  const { id, version, data, plots } = board;
  if (version !== 1 || !name(id) || !Array.isArray(plots) || !plots.length) {
    throw new TypeError("Expected a version 1 board with an id and at least one plot.");
  }
  fields(data, ["url", "filterId"]);
  if (!name(data.url) || !/^\.\/assets\/[a-zA-Z0-9][a-zA-Z0-9._ -]*\.json$/.test(data.url)) {
    throw new TypeError("Expected a local dataset path such as ./assets/cases.json.");
  }
  if (data.filterId !== undefined && !name(data.filterId)) {
    throw new TypeError("Expected a nonblank filterId.");
  }

  for (const plot of plots) {
    fields(plot, ["type", "data", "layout", "state"]);
    switch (plot.type) {
      case "MetaDataHistogram":
        fields(plot.data, ["property"]);
        break;
      case "MetaDataScatter":
        fields(plot.data, ["xProperty", "yProperty", "cProperty"]);
        break;
      case "LineSeries":
        fields(plot.data, []);
        break;
      case "GLTFViewer":
        if (plots.length !== 1) {
          throw new TypeError("Place the model on its own board.");
        }
        validateFigure({ version, id, ...plot });
        break;
      default:
        throw new TypeError("Unsupported board plot type.");
    }
  }
  return board;
}

// A section may appear before the histogram. Read the whole case table once,
// independent of which plot Obsidian happens to mount first.
export function readCases(source) {
  const table = JSON.parse(source);
  fields(table, ["items", "series"]);
  const { items } = table;
  if (!Array.isArray(items) || !items.length) {
    throw new TypeError("Expected a nonempty items array.");
  }
  const ids = new Set();
  for (const row of items) {
    const id = row?.itemId;
    if ((!name(id) && !Number.isSafeInteger(id)) || ids.has(id)) {
      throw new TypeError("Expected a unique itemId for each case.");
    }
    ids.add(id);
    for (const [key, value] of Object.entries(row)) {
      if (Object.hasOwn(Object.prototype, key) ||
          (typeof value !== "string" && !Number.isFinite(value))) {
        throw new TypeError("Invalid metadata field " + key + ".");
      }
    }
  }
  return { ...table, ids };
}

export function checkPlots({ version, id, plots }, { items, ids, series }) {
  for (const plot of plots) {
    const { type, data } = plot;
    if (type === "GLTFViewer") {
      continue;
    }
    if (type === "LineSeries") {
      validateFigure({ version, id, ...plot, data: { series } });
      if (series.some(profile => !ids.has(profile.itemId))) {
        throw new TypeError("Each profile needs a matching case.");
      }
      continue;
    }
    const keys = ["itemId", ...new Set(Object.values(data))];
    if (!keys.every(key => name(key) && Object.hasOwn(items[0], key))) {
      throw new TypeError("Unknown metadata property.");
    }
    const rows = items.map(row => Object.fromEntries(keys.map(key => [key, row[key]])));
    validateFigure({ version, id, ...plot, data: { ...data, items: rows } });
  }
}
