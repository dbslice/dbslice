// Register transforms for the fetchPlotData context while preserving direct calls.
//
// getDataFilterFunc returns a transform by its existing JSON dataFilterType name.

import { lineSeriesFromDerivedData } from "./lineSeriesFromDerivedData.js";
import { lineSeriesFromLines } from "./lineSeriesFromLines.js";
import { lineSeriesFromCsv } from "./lineSeriesFromCsv.js";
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
