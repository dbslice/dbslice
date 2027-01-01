// Describe the public session format using the registered plot schemas.
//
// sessionSchema is JSON Schema 2020-12. A group can contain ordinary plot
// declarations and a template for the viewers it generates from its selection.

import { plotDefinitions } from "../../plot/getComponentFromType.js";
import { nonblank as name } from "../model/dataSchema.js";
import { Dataset } from "../model/Dataset.js";
import { Filter } from "../model/Filter.js";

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

function plotSchema(definitions) {
  const templateDefinitions = definitions.filter(definition => definition.templateSchema);
  const templates = templateDefinitions.map(({ type, schema, templateSchema }) => {
    const properties = {
      type: { const: type },
      position: record(dimensions),
      ...schema,
      data: templateSchema,
    };
    return record(properties, ["type", "data"]);
  });
  const template = { oneOf: templates };

  // Select the branch by name so an invalid axis is diagnosed on the right plot.
  const variants = definitions.map(({ type, schema, container }) => {
    const properties = { type: { const: type }, position, ...schema };
    if (container) {
      properties.plots = plots;
      properties.ctrl = template;
    }
    return {
      if: { properties: { type: { const: type } } },
      then: record(properties, container ? ["type"] : ["type", "data"]),
    };
  });
  return {
    type: "object",
    required: ["type"],
    properties: { type: { enum: definitions.map(definition => definition.type) } },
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

export const sessionSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $defs: { plot: plotSchema(plotDefinitions), board },
  ...record({
    version: { const: 1 },
    datasets: list(Dataset.schema),
    filters: list(Filter.schema),
    dimensions: list(record({ name, value: number }, ["name", "value"])),
    boards: list({ $ref: "#/$defs/board" }),
  }),
};
