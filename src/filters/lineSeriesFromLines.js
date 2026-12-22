// Attach item metadata to lines that already contain {x, y} points.
//
// lineSeriesFromLines keeps each point array intact and uses its response
// index to look up the corresponding item ID, label and colour key.

import { createSeriesEntry } from "./createSeriesEntry.js";

function lineSeriesFromLines(rawData, itemsOnPlot = [], config = {}) {
  const series = [];

  rawData.forEach((line, index) => {
    series.push(createSeriesEntry(line, index, itemsOnPlot, config));
  });

  return { series };
}

export { lineSeriesFromLines };
