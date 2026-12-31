// Validate a complete plot declaration before a host binds data or draws it.
//
// validatePlot uses the trusted plot module's JSON Schemas and then checks
// relationships between fields. It returns the original inputs unchanged.

import { checkJson, checkSchema } from "../core/composition/checkJson.js";

export function validatePlot(definition, inputs) {
  checkJson(inputs, "plot");
  const schema = {
    type: "object",
    required: ["data"],
    additionalProperties: false,
    properties: definition.schema,
  };
  checkSchema(inputs, schema, definition.type);

  const { data, layout = {}, state = {} } = inputs;
  definition.validate?.({ data, layout, state });
  return inputs;
}
