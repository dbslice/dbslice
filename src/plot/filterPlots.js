// Build the filter menu from the metadata plots in the registry.
//
// filterPlots combines field roles with each definition's schema.
// createFilterPlot prepares a linked component for the chosen properties.

import { plotDefinitions } from "./getComponentFromType.js";
import { validatePlot } from "./validatePlot.js";

function menuEntry(definition) {
  const { properties, required } = definition.schema.data;
  const fields = Object.entries(definition.fields).map(([name, role]) => ({
    name,
    role,
    label: properties[name].title,
    array: properties[name].type === "array",
    required: required.includes(name),
  }));
  // Choose single values such as an output before selecting its inputs.
  fields.sort((a, b) => Number(a.array) - Number(b.array));
  return { name: definition.title, definition, fields };
}

export const filterPlots = plotDefinitions.filter(definition => definition.fields).map(menuEntry);

/** Colour uses row values. Only axes and filter controls require filter dimensions. */
export function metadataChoices(dataset, filter = dataset) {
  const columns = {
    continuous: filter.continuousProperties,
    categorical: filter.categoricalProperties,
    colour: [...new Set([...dataset.categoricalProperties, ...dataset.continuousProperties])],
  };
  const choices = [];
  for (const entry of filterPlots) {
    const { acceptsProperty, distinctFields } = entry.definition;
    const fields = entry.fields.map(field => {
      const options = columns[field.role].filter(name =>
        name !== "itemId" && (!acceptsProperty || acceptsProperty(dataset, name))
      );
      return { ...field, options };
    });
    const required = fields.filter(field => field.required);
    const minimum = distinctFields ? required.length : 1;
    if (required.every(field => field.options.length >= minimum)) {
      choices.push({ ...entry, fields });
    }
  }
  return choices;
}

export function filterPlotSpec({ definition }, filterId, properties) {
  return {
    type: definition.type,
    data: { filterId, ...properties },
    layout: { title: definition.getTitle(properties), icons: ["remove"] },
  };
}

export function createFilterPlot(entry, filterId, properties, resources) {
  const { definition } = entry;
  const { type, ...inputs } = filterPlotSpec(entry, filterId, properties);
  validatePlot(definition, inputs);
  const prepared = definition.prepareInputs?.(inputs, resources) ?? inputs;
  return new definition.Component({
    ...prepared,
    spec: { type, ...inputs },
    layout: structuredClone(prepared.layout),
  });
}
