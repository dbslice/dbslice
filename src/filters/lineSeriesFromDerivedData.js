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
      endpoints.add(`${segment[0][0]},${segment[0][1]}`);
      endpoints.add(`${segment[1][0]},${segment[1][1]}`);
    });

    const points = Array.from(endpoints).map((key) => key.split(",").map(Number));
    const line = points.map((point) => ({ x: point[0], y: point[1] }));
    line.sort((a, b) => a.x - b.x);
    series.push({ label: itemId, data: line, itemId });
  });

  return { series };
}

export { lineSeriesFromDerivedData };
