import { getComponentFromType } from "../../plot/getComponentFromType.js";

const filterPlotDefinitions = {
  Histogram: {
    componentType: "MetaDataHistogram",
    dataNeeded: [{ name: "property", type: "continuous" }],
    getTitle: ({ property }) => property,
  },
  "Bar chart": {
    componentType: "MetaDataBarChart",
    dataNeeded: [{ name: "property", type: "categorical" }],
    getTitle: ({ property }) => property,
  },
  "Scatter plot": {
    componentType: "MetaDataScatter",
    dataNeeded: [
      { name: "xProperty", type: "continuous" },
      { name: "yProperty", type: "continuous" },
      { name: "cProperty", type: "categorical" },
    ],
    getTitle: ({ yProperty }) => yProperty,
  },
  "Rank correlation": {
    componentType: "MetaDataRankCorrBarChart",
    dataNeeded: [
      { name: "outputProperty", type: "continuous" },
      { name: "inputProperties", type: "continuous", array: true },
    ],
    getTitle: ({ outputProperty }) => `Correlation for ${outputProperty}`,
  },
};

function getFilterPlotDefinition(plotType) {
  return filterPlotDefinitions[plotType] || null;
}

function getFilterPlotTypes() {
  return Object.keys(filterPlotDefinitions);
}

function createFilterPlotBox({ BoxClass, plotType, filterId, dataProperties }) {
  const definition = getFilterPlotDefinition(plotType);
  if (!definition) return null;

  const componentClass = getComponentFromType(definition.componentType);
  const title = definition.getTitle(dataProperties);
  const component = new componentClass({
    data: { filterId, ...dataProperties },
    layout: { title, icons: ["remove"] },
  });

  return new BoxClass({
    x: 0,
    y: 0,
    width: 250,
    height: 200,
    component,
  });
}

export { createFilterPlotBox, getFilterPlotDefinition, getFilterPlotTypes };
