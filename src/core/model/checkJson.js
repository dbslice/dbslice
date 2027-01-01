// Check the JSON boundary shared by datasets, sessions and plot declarations.
//
// checkJson rejects executable inputs before any fields are read. checkSchema
// checks the structure of a JSON value and reports the offending path.

import { validate } from "@cfworker/json-schema";

// A JavaScript caller can pass getters, sparse arrays or non-finite numbers
// that JSON Schema assumes have already been excluded by a JSON reader.
export function checkJson(value, path, parents = new Set()) {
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
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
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

export function checkFields(value, allowed, path) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`Expected an object at ${path}.`);
  }
  for (const field of Object.keys(value)) {
    if (!allowed.includes(field)) {
      throw new TypeError(`Unknown field at ${path}.${field}.`);
    }
  }
}

export function checkSchema(value, schema, root) {
  const result = validate(value, schema, "2020-12");

  if (!result.valid) {
    // The last error inside oneOf describes only the last alternative.
    const error = result.errors.find(entry => entry.keyword === "oneOf") ?? result.errors.at(-1);
    const inputPath = error.instanceLocation.replace(/^#/, root);
    let reason = error.error;
    if (error.keyword === "false") {
      reason = "Unknown field.";
    } else if (error.keyword === "oneOf") {
      const schemaPath = error.keywordLocation.split("/").slice(1, -1);
      let field = schema;
      for (const key of schemaPath) {
        field = field?.[key];
        if (key === "$ref" && field?.startsWith("#/")) {
          const referencePath = field.slice(2).split("/");
          field = schema;
          for (const name of referencePath) {
            field = field?.[name];
          }
        }
      }
      reason = field?.description ?? reason;
    }
    throw new TypeError(`${inputPath} — ${reason}`);
  }
}
