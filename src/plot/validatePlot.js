// Validate a complete plot declaration before a host binds data or draws it.
//
// validatePlot uses the trusted plot module's JSON Schemas and then checks
// relationships between fields. It returns the original inputs unchanged.

import { validate } from "@cfworker/json-schema";

export function validatePlot(definition, inputs) {
  checkJson(inputs, "plot", new Set());
  const schema = {
    type: "object",
    required: ["data"],
    additionalProperties: false,
    properties: definition.schema,
  };
  const result = validate(inputs, schema, "2020-12");

  if (!result.valid) {
    // The last error inside oneOf describes only the last alternative.
    const error = result.errors.find(entry => entry.keyword === "oneOf") ?? result.errors.at(-1);
    const path = error.instanceLocation.replace(/^#/, definition.type);
    let reason = error.error;
    if (error.keyword === "false") {
      reason = "Unknown field.";
    } else if (error.keyword === "oneOf") {
      const keys = error.keywordLocation.split("/").slice(1, -1);
      const field = keys.reduce((parent, key) => parent?.[key], schema);
      reason = field?.description ?? reason;
    }
    throw new TypeError(`${path} — ${reason}`);
  }

  const { data, layout = {}, state = {} } = inputs;
  definition.validate?.({ data, layout, state });
  return inputs;
}

// A JavaScript caller can pass getters, sparse arrays or non-finite numbers
// that JSON Schema assumes have already been excluded by a JSON reader.
function checkJson(value, path, parents) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return;
  }
  if (typeof value !== "object" || parents.has(value)) {
    throw new TypeError(`Expected a JSON value at ${path}.`);
  }

  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (!array && prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`Expected a plain object at ${path}.`);
  }
  parents.add(value);
  let index = 0;
  for (const key of Reflect.ownKeys(value)) {
    if (array && key === "length") {
      continue;
    }
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !field.enumerable || !Object.hasOwn(field, "value")) {
      throw new TypeError(`Expected a JSON field at ${path}.${String(key)}.`);
    }
    if (array && key !== String(index++)) {
      throw new TypeError(`Expected a dense array at ${path}.`);
    }
    const child = array ? `${path}[${key}]` : `${path}.${key}`;
    checkJson(field.value, child, parents);
  }
  if (array && index !== value.length) {
    throw new TypeError(`Expected a dense array at ${path}.`);
  }
  parents.delete(value);
}
