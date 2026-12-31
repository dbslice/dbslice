// Describe the metadata plots available from the filter menu.
//
// Each entry pairs a definition with the fields and title used by the form.
// Only the definition's stable type appears in the saved plot.

import * as MetaDataBarChart from "./MetaDataBarChart.js";
import * as MetaDataRankCorrBarChart from "./MetaDataRankCorrBarChart.js";
import * as MetaDataScatter from "./MetaDataScatter.js";
import * as MetaDataHistogram from "./MetaDataHistogram.js";
import { validatePlot } from "./validatePlot.js";

export const filterPlots = [
  {
    name: "Histogram",
    definition: MetaDataHistogram,
    dataNeeded: [{ name: "property", type: "continuous" }],
    getTitle: ({ property }) => property,
  },
  {
    name: "Bar chart",
    definition: MetaDataBarChart,
    dataNeeded: [{ name: "property", type: "categorical" }],
    getTitle: ({ property }) => property,
  },
  {
    name: "Scatter plot",
    definition: MetaDataScatter,
    dataNeeded: [
      { name: "xProperty", type: "continuous" },
      { name: "yProperty", type: "continuous" },
      { name: "cProperty", type: "categorical" },
    ],
    getTitle: ({ yProperty }) => yProperty,
  },
  {
    name: "Rank correlation",
    definition: MetaDataRankCorrBarChart,
    dataNeeded: [
      { name: "outputProperty", type: "continuous" },
      { name: "inputProperties", type: "continuous", array: true },
    ],
    getTitle: ({ outputProperty }) => `Correlation for ${outputProperty}`,
  },
];

export function createFilterPlot({ definition, getTitle }, filterId, properties, resources) {
  const inputs = {
    data: { filterId, ...properties },
    layout: { title: getTitle(properties), icons: ["remove"] },
  };
  validatePlot(definition, inputs);
  const prepared = definition.prepareInputs?.(inputs, resources) ?? inputs;
  return new definition.Component({
    ...prepared,
    spec: { type: definition.type, ...inputs },
    layout: structuredClone(prepared.layout),
  });
}
