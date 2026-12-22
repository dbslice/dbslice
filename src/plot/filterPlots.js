// Describe the metadata plots available from the filter menu.
//
// filterPlotDefinitions pairs each class's saved type with the inputs and title used
// by the menu. filterPlots retains the original list of names and required fields.

import { MetaDataBarChart } from "./MetaDataBarChart.js";
import { MetaDataRankCorrBarChart } from "./MetaDataRankCorrBarChart.js";
import { MetaDataScatter } from "./MetaDataScatter.js";
import { MetaDataHistogram } from "./MetaDataHistogram.js";

export const filterPlotDefinitions = {
  Histogram: {
    componentType: MetaDataHistogram.componentType,
    dataNeeded: [{ name: "property", type: "continuous" }],
    getTitle: ({ property }) => property,
  },
  "Bar chart": {
    componentType: MetaDataBarChart.componentType,
    dataNeeded: [{ name: "property", type: "categorical" }],
    getTitle: ({ property }) => property,
  },
  "Scatter plot": {
    componentType: MetaDataScatter.componentType,
    dataNeeded: [
      { name: "xProperty", type: "continuous" },
      { name: "yProperty", type: "continuous" },
      { name: "cProperty", type: "categorical" },
    ],
    getTitle: ({ yProperty }) => yProperty,
  },
  "Rank correlation": {
    componentType: MetaDataRankCorrBarChart.componentType,
    dataNeeded: [
      { name: "outputProperty", type: "continuous" },
      { name: "inputProperties", type: "continuous", array: true },
    ],
    getTitle: ({ outputProperty }) => `Correlation for ${outputProperty}`,
  },
};

export const filterPlots = Object.entries(filterPlotDefinitions).map(([name, definition]) => ({
  name,
  dataNeeded: definition.dataNeeded,
}));
