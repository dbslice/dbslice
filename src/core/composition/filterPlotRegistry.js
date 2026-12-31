// Create a box from the plot and fields chosen in the filter menu.
//
// createFilterPlotBox resolves the same component type as a saved board.

import { getPlotDefinition } from "../../plot/getComponentFromType.js";
import { validatePlot } from "../../plot/validatePlot.js";
import { filterPlotDefinitions } from "../../plot/filterPlots.js";

function getFilterPlotDefinition(plotType) {
  return Object.hasOwn(filterPlotDefinitions, plotType) ? filterPlotDefinitions[plotType] : null;
}

function getFilterPlotTypes() {
  return Object.keys(filterPlotDefinitions);
}

function createFilterPlotBox({ BoxClass, resources, plotType, filterId, dataProperties }) {
  const menu = getFilterPlotDefinition(plotType);
  if (!menu) {
    return null;
  }

  const definition = getPlotDefinition(menu.componentType);
  const inputs = {
    data: { filterId, ...dataProperties },
    layout: { title: menu.getTitle(dataProperties), icons: ["remove"] },
  };
  validatePlot(definition, inputs);
  const prepared = definition.prepareInputs?.(inputs, resources) ?? inputs;
  const component = new definition.Component({
    ...prepared,
    spec: { type: definition.type, ...inputs },
    layout: structuredClone(prepared.layout),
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
