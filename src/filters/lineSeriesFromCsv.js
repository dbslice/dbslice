// Convert per-item CSV responses to line series.
//
// lineSeriesFromCsv accepts raw text or parsed rows. It defaults to the first
// two columns and uses the same column for both axes if only one is present.

import * as d3 from "d3v7";
import { createSeriesEntry } from "./createSeriesEntry.js";

const column = { type: "string", pattern: "\\S" };

export const csvFields = {
  xProperty: column,
  yProperty: column,
  skipFirstLine: { type: "boolean" },
  skipFirstNLines: { type: "integer", minimum: 0 },
  skipCommentLines: { type: "boolean" },
  skipCommentChar: { type: "string", minLength: 1, maxLength: 1 },
  spaceSeparated: { type: "boolean" },
};

function lineSeriesFromCsv(rawData, itemsOnPlot = [], config = {}) {
  const series = [];

  rawData.forEach((rows, index) => {
    let csvRows = rows;

    if (typeof rows === "string") {
      // Both skips apply in sequence, followed by any leading comment lines.
      let lines = rows.split("\n");
      if (config.skipFirstLine) {
        lines = lines.slice(1);
      }
      if (config.skipFirstNLines !== undefined) {
        lines = lines.slice(config.skipFirstNLines);
      }
      if (config.skipCommentLines) {
        const commentChar = config.skipCommentChar ?? "#";
        let headerIndex = 0;
        while (headerIndex < lines.length && lines[headerIndex][0] === commentChar) {
          headerIndex++;
        }
        lines = lines.slice(headerIndex);
      }

      if (config.spaceSeparated) {
        lines = lines.map((line) => {
          const fields = line.split(" ").filter((field) => field.length > 0);
          return fields.join(",");
        });
      } else if (lines.length) {
        const header = lines[0].split(",").map((field) => field.trim());
        lines[0] = header.join(",");
      }

      const csvText = lines.join("\n");
      csvRows = d3.csvParse(csvText);
    }

    if (!csvRows || !csvRows.length) {
      return;
    }

    const keys = Object.keys(csvRows[0]);
    const xKey = config.xProperty || keys[0];
    const yKey = config.yProperty || keys[1] || keys[0];

    const line = csvRows.map((row) => ({
      x: +row[xKey],
      y: +row[yKey],
    }));

    series.push(createSeriesEntry(line, index, itemsOnPlot, config));
  });

  return { series };
}

export { lineSeriesFromCsv };
