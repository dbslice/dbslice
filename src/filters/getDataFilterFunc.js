// Register data transforms for named sources and direct JavaScript callers.
//
// Source declarations can select only a transform with a matching input
// and output type. Direct callers also have access to trusted transforms.

import { lineSeriesFromDerivedData } from "./lineSeriesFromDerivedData.js";
import { lineSeriesFromLines } from "./lineSeriesFromLines.js";
import { csvFields, lineSeriesFromCsv } from "./lineSeriesFromCsv.js";
import { lineSeriesFromTimeSnapshotCsv } from "./lineSeriesFromTimeSnapshotCsv.js";
import { triMeshFromComponents } from "./triMeshFromComponents.js";

function lineTransform(transform) {
  return (payload, context, config = {}) => {
    // Direct callers supply the item IDs and configuration as separate arguments.
    if (Array.isArray(context) || context == null) {
      return transform(payload, context ?? [], config);
    }

    // A single URL can supply one line, parsed table or text file. Per-item
    // requests already have an outer array in the order of the selected IDs.
    const singleTable = Array.isArray(payload)
      && payload.length > 0
      && !Array.isArray(payload[0])
      && typeof payload[0] === "object";
    const singleFile = !context.itemsOnPlot && (singleTable || typeof payload === "string");
    const responses = singleFile ? [payload] : payload;
    return transform(responses, context.itemsOnPlot ?? [], context.config ?? {});
  };
}

const transforms = {
  lineSeriesFromLines: lineTransform(lineSeriesFromLines),
  lineSeriesFromCsv: lineTransform(lineSeriesFromCsv),
  lineSeriesFromTimeSnapshotCsv: lineTransform(lineSeriesFromTimeSnapshotCsv),

  lineSeriesFromDerivedData(payload, context, config = {}) {
    return lineSeriesFromDerivedData(payload, null, context?.config ?? config);
  },

  triMeshFromComponents(payload, context) {
    return triMeshFromComponents(payload, context?.config ?? context);
  },
};

function getDataFilterFunc(dataFilterType) {
  // An unrecognised transform would silently pass raw data to the plot.
  if (dataFilterType === "threeMeshFromStruct") {
    throw new TypeError('The "threeMeshFromStruct" filter was removed. Use TM3 data with TriMesh3D.');
  }
  if (Object.hasOwn(transforms, dataFilterType)) {
    return transforms[dataFilterType];
  }
}

export { getDataFilterFunc };

const cProperty = { type: "string", pattern: "\\S" };
const sourceTransforms = {
  lineSeriesFromLines: { type: "lineSeries", input: "json", fields: { cProperty } },
  lineSeriesFromCsv: { type: "lineSeries", input: "text", fields: { cProperty, ...csvFields } },
  lineSeriesFromTimeSnapshotCsv: {
    type: "lineSeries",
    input: "text",
    fields: { cProperty, yProperty: csvFields.yProperty },
    multiplePerItem: true,
  },
  lineSeriesFromDerivedData: {
    type: "lineSeries", input: "derived", fields: { joinSegments: { type: "boolean" } },
  },
};

export function sourceTransform({ type, transform, derivedDataName }) {
  const derived = derivedDataName !== undefined;
  const name = transform ?? (derived ? "lineSeriesFromDerivedData" : "lineSeriesFromLines");
  const entry = Object.hasOwn(sourceTransforms, name) && sourceTransforms[name];
  if (!entry || entry.type !== type || (entry.input === "derived") !== derived) {
    throw new TypeError(`Unsupported ${type} transform "${name}".`);
  }
  return {
    apply(payload, context) {
      // Removing a mesh cut publishes an empty row for that case.
      if (derived) {
        payload = payload.filter(row => row.data.length !== 0);
      }
      const result = transforms[name](payload, context);
      const ids = context.itemsOnPlot;
      if (ids && entry.multiplePerItem) {
        // Several steps from one case must not mask another case's empty file.
        const represented = new Set(result.series.map(profile => profile.itemId));
        for (const id of ids) {
          if (!represented.has(id)) {
            throw new TypeError(`Missing profiles for itemId "${id}".`);
          }
        }
      } else if (ids && result.series.length !== ids.length) {
        throw new TypeError("Expected one profile per requested case.");
      }
      // Direct transforms can use the numeric case ID as a fallback label.
      for (const profile of result.series) {
        profile.label = String(profile.label);
      }
      return result;
    },
    multiplePerItem: entry.multiplePerItem ?? false,
    input: entry.input,
    config: { type: "object", additionalProperties: false, properties: entry.fields },
  };
}
