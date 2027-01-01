// Expand a CSV table into one line per timestep.
//
// lineSeriesFromTimeSnapshotCsv uses a common Y column and takes X values
// from the remaining columns in numeric timestep order. All steps share the item ID.

import { csvParseRows } from "d3v7";
import { createSeriesEntry } from "./createSeriesEntry.js";

// Blank cells, null and booleans must never become measured zeroes.
function numericValue(value) {
  if (typeof value === "string" && value.trim()) {
    return Number(value);
  }
  return typeof value === "number" ? value : NaN;
}

function lineSeriesFromTimeSnapshotCsv(rawData, itemsOnPlot = [], config = {}) {
  const series = [];

  rawData.forEach((table, index) => {
    // Keep raw CSV rows intact until their width has been checked. An object
    // parser would silently discard extra cells and collapse duplicate headers.
    const text = typeof table === "string";
    const rows = text ? csvParseRows(table) : table;
    const header = text ? rows.shift() : rows?.columns;
    if (!rows?.length) {
      return;
    }

    const columns = header ?? Object.keys(rows[0]);
    const yName = config.yProperty ?? columns.find(name => !Number.isFinite(numericValue(name)));
    if (!yName?.trim() || !columns.includes(yName)) {
      throw new TypeError("Expected a shared Y column in the time snapshot CSV.");
    }
    if (new Set(columns).size !== columns.length) {
      throw new TypeError("Expected distinct column names in the time snapshot CSV.");
    }

    // Raw rows use column indices. Tables already parsed by the host use field names.
    const yKey = text ? columns.indexOf(yName) : yName;
    const steps = [];
    for (const [i, name] of columns.entries()) {
      if (name !== yName) {
        steps.push({ name, key: text ? i : name, time: numericValue(name), line: [] });
      }
    }
    if (!steps.length || steps.some(step => !Number.isFinite(step.time))) {
      throw new TypeError("Expected numeric timestep columns in the time snapshot CSV.");
    }
    if (new Set(steps.map(step => step.time)).size !== steps.length) {
      throw new TypeError("Expected distinct timesteps in the time snapshot CSV.");
    }

    for (const [i, row] of rows.entries()) {
      if (text && row.length !== columns.length) {
        throw new TypeError(`Expected ${columns.length} fields at time snapshot row ${i + 1}.`);
      }
      const y = numericValue(row[yKey]);
      for (const step of steps) {
        const x = numericValue(row[step.key]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          throw new TypeError(`Invalid time snapshot at row ${i + 1}, timestep ${step.name}.`);
        }
        step.line.push({ x, y });
      }
    }

    steps.sort((a, b) => a.time - b.time);
    for (const { line, name } of steps) {
      series.push(createSeriesEntry(line, index, itemsOnPlot, config, name));
    }
  });

  return { series };
}

export { lineSeriesFromTimeSnapshotCsv };
