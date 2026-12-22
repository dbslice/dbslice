// Expand a parsed CSV table into one line per timestep.
//
// lineSeriesFromTimeSnapshotCsv uses a common Y column and takes X values
// from the remaining columns in numeric timestep order. All steps share the item ID.

import { createSeriesEntry } from "./createSeriesEntry.js";

function lineSeriesFromTimeSnapshotCsv(rawData, itemsOnPlot = [], config = {}) {
  const series = [];

  rawData.forEach((rows, index) => {
    if (!rows || !rows.length) {
      return;
    }

    // Without an explicit Y property, take the first non-numeric header.
    const yKey = config.yProperty || Object.keys(rows[0]).find((key) => isNaN(+key));
    const stepKeys = Object.keys(rows[0])
      .filter((key) => key !== yKey)
      .sort((a, b) => (+a) - (+b));

    stepKeys.forEach((stepKey) => {
      const line = rows.map((row) => ({
        x: +row[stepKey],
        y: +row[yKey],
      }));

      series.push(createSeriesEntry(line, index, itemsOnPlot, config, stepKey));
    });
  });

  return { series };
}

export { lineSeriesFromTimeSnapshotCsv };
