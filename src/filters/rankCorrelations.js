// Calculate the signed rank bars shared by the board and embedded figures.
//
// The host supplies cases in descending output order. The installed
// sampleRankCorrelation breaks ties by row order, so preserve that ordering.

import { sampleRankCorrelation } from "simple-statistics";

export function rankCorrelations(rows, inputProperties, outputProperty) {
  const output = rows.map((row) => row[outputProperty]);
  const bars = inputProperties.map((key) => {
    const input = rows.map((row) => row[key]);
    return { key, value: sampleRankCorrelation(input, output) };
  });
  // Equal magnitudes retain the declared input order.
  return bars.sort((a, b) => Math.abs(a.value) - Math.abs(b.value));
}
