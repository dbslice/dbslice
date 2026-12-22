// Create a box from the plot and fields chosen in the filter menu.
//
// createFilterPlotBox resolves the same component type as a saved board.

import { getComponentFromType } from "../../plot/getComponentFromType.js";
import { filterPlotDefinitions } from "../../plot/filterPlots.js";

function getFilterPlotDefinition(plotType) {
  return Object.hasOwn(filterPlotDefinitions, plotType) ? filterPlotDefinitions[plotType] : null;
}

function getFilterPlotTypes() {
  return Object.keys(filterPlotDefinitions);
}

function createFilterPlotBox({ BoxClass, plotType, filterId, dataProperties }) {
  const definition = getFilterPlotDefinition(plotType);
  if (!definition) {
    return null;
  }

  const PlotClass = getComponentFromType(definition.componentType);
  const title = definition.getTitle(dataProperties);
  const component = new PlotClass({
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
