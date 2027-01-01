// Describe case IDs, metadata, filter criteria and sampled profiles shared by models and plots.
//
// Declarations and resolved tables use the same types and preserve numeric and string IDs.

export const nonblank = { type: "string", pattern: "\\S" };
export const itemId = {
  description: "Supply a nonblank string or a safe integer.",
  oneOf: [
    nonblank,
    { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER },
  ],
};

export const itemIds = { type: "array", items: itemId, uniqueItems: true };

export const property = { ...nonblank, not: { const: "itemId" } };
export const category = { type: ["number", "string"] };

export const range = {
  type: "array",
  description: "Supply [] or a pair of endpoints.",
  items: { type: "number" },
  oneOf: [{ maxItems: 0 }, { minItems: 2, maxItems: 2 }],
};
export const selectedKeys = { type: "array", items: category, uniqueItems: true };

export function checkRange(values) {
  if (values?.length && values[0] > values[1]) {
    throw new TypeError("Expected ordered endpoints at state.range.");
  }
}

export function checkItemIds(rows, path) {
  const ids = new Set();
  for (const [i, row] of rows.entries()) {
    if (ids.has(row.itemId)) {
      throw new TypeError(`Duplicate itemId at ${path}[${i}].itemId.`);
    }
    ids.add(row.itemId);
  }
  return ids;
}

const points = {
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["x", "y"],
    properties: { x: { type: "number" }, y: { type: "number" } },
  },
};

export const seriesSchema = {
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    required: ["itemId", "data"],
    additionalProperties: false,
    properties: { itemId, label: { type: "string" }, cKey: category, data: points },
  },
};

// Dataset columns and source dimensions become keys on ordinary objects.
function propertyNameSchema() {
  return {
    ...nonblank,
    not: { enum: [...Object.getOwnPropertyNames(Object.prototype), "prototype"] },
  };
}
export const propertyName = /* @__PURE__ */ propertyNameSchema();
