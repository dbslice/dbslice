// Build line series from a derived store, where each row carries its own item ID.
//
// lineSeriesFromDerivedData preserves the stored data by default. For a single
// continuous profile, joinSegments sorts distinct points by their profile coordinate.

function lineSeriesFromDerivedData(derivedData, _itemsOnPlot, config) {
  const series = [];

  derivedData.forEach((entry) => {
    const itemId = entry.itemId;
    const data = entry.data;
    if (!config.joinSegments) {
      series.push({ label: itemId, data, itemId });
      return;
    }

    // Adjacent segments share endpoints. Use both coordinates so samples with
    // the same profile coordinate but different field values remain distinct.
    const endpoints = new Set();
    data.forEach((segment) => {
      const start = segment[0];
      const end = segment[1];
      endpoints.add(`${start[0]},${start[1]}`);
      endpoints.add(`${end[0]},${end[1]}`);
    });

    const line = Array.from(endpoints, (key) => {
      const [x, y] = key.split(",").map(Number);
      return { x, y };
    });
    line.sort((a, b) => a.x - b.x);
    series.push({ label: itemId, data: line, itemId });
  });

  return { series };
}

export { lineSeriesFromDerivedData };
