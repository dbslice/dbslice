// Describe the public session format using the registered plot schemas.
//
// sessionSchema is JSON Schema 2020-12. A group can contain ordinary plot
// declarations and a template for the viewers it generates from its selection.

import { getPlotClasses, getPlotDefinition } from "../../plot/getComponentFromType.js";
import { nonblank as name, property } from "../../plot/plotSchema.js";
import { datasetSchema } from "./sessionDataset.js";

const size = { type: "number", exclusiveMinimum: 0 };
const number = { type: "number" };
const dimensions = { width: size, height: size };

function record(properties, required = []) {
  return { type: "object", additionalProperties: false, properties, required };
}

function list(items) {
  return { type: "array", items };
}

const position = {
  ...record({ ...dimensions, x: number, y: number }),
  dependentRequired: { x: ["y"], y: ["x"] },
};
const layout = record({
  columns: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  gap: { type: "number", minimum: 0 },
  height: size,
  minColumnWidth: size,
});

const plots = list({ $ref: "#/$defs/plot" });
const template = {
  $ref: "#/$defs/plot",
  properties: {
    type: { enum: ["GLTFViewer", "TriMesh3D"] },
    position: record(dimensions),
    data: record({ url: { type: "string", pattern: "\\$\\{itemId\\}" } }, ["url"]),
  },
};

function plotSchema() {
  const types = getPlotClasses().map(component => component.componentType);
  // Select the branch by name so an invalid axis is diagnosed on the right plot.
  const variants = types.map(type => {
    const { schema } = getPlotDefinition(type);
    const properties = { type: { const: type }, position, ...schema };
    const group = type === "PlotGroup";
    if (group) {
      properties.plots = plots;
      properties.ctrl = template;
    }
    return {
      if: { properties: { type: { const: type } } },
      then: record(properties, group ? ["type"] : ["type", "data"]),
    };
  });
  return {
    type: "object",
    required: ["type"],
    properties: { type: { enum: types } },
    allOf: variants,
  };
}

const board = record({
  id: name,
  position: record(dimensions),
  layout,
  plots: list({
    $ref: "#/$defs/plot",
    properties: { position: { required: ["x", "y"] } },
  }),
}, ["id", "plots"]);

// A filter may still constrain other plots after its last control is removed.
const filterState = list({
  description: "Supply a property and either range or selectedKeys.",
  oneOf: ["MetaDataHistogram", "MetaDataBarChart"].map(type => {
    const fields = getPlotDefinition(type).schema.state.properties;
    return record({ property, ...fields }, ["property", ...Object.keys(fields)]);
  }),
});

export const sessionSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $defs: { plot: plotSchema(), board },
  ...record({
    version: { const: 1 },
    datasets: list(datasetSchema),
    filters: list(record({ id: name, datasetId: name, state: filterState }, ["id", "datasetId"])),
    dimensions: list(record({ name, value: number }, ["name", "value"])),
    boards: list({ $ref: "#/$defs/board" }),
  }),
};
