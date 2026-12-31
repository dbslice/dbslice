// Share JSON Schema fragments for fields with the same meaning across plots.
//
// Each plot chooses its own inputs and adds its own display options.

export const nonblank = { type: "string", pattern: "\\S" };
export const itemId = {
  description: "Supply a nonblank string or a safe integer.",
  oneOf: [
    nonblank,
    { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER },
  ],
};

const spacing = { type: "number", minimum: 0 };
export const margin = {
  type: "object",
  additionalProperties: false,
  properties: { top: spacing, right: spacing, bottom: spacing, left: spacing },
};

export const commonLayout = {
  title: { type: "string" },
  icons: { type: "array", items: { enum: ["remove", "filter", "add"] } },
  highlightItems: { type: "boolean" },
};
