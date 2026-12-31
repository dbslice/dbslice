// Look up plot classes by the stable type each class declares for saved boards.
//
// getPlotClasses reads the class references on demand because PlotGroup uses
// this registry for its own children. getComponentFromType resolves a saved type.

import * as Group from "./PlotGroup.js";
import * as TriMesh3D from "./TriMesh3D.js";
import * as GLTFViewer from "./GLTFViewer.js";
import * as LineSeries from "./LineSeries.js";
import * as LineSeriesGL from "./LineSeriesGL.js";
import * as Sliders from "./DimensionSliders.js";
import * as MetaDataBarChart from "./MetaDataBarChart.js";
import * as MetaDataRankCorrBarChart from "./MetaDataRankCorrBarChart.js";
import * as MetaDataScatter from "./MetaDataScatter.js";
import * as MetaDataHistogram from "./MetaDataHistogram.js";
import * as ExtractTilesViewer from "./ExtractTilesViewer.js";

export const plotDefinitions = Object.freeze([
  Group, TriMesh3D, GLTFViewer, LineSeries, LineSeriesGL, Sliders, MetaDataBarChart,
  MetaDataRankCorrBarChart, MetaDataScatter, MetaDataHistogram, ExtractTilesViewer,
]);

export function getPlotDefinition(type) {
  return plotDefinitions.find(definition => definition.type === type);
}

export function getPlotClasses() {
  return plotDefinitions.map(definition => definition.Component);
}

export function getComponentFromType(type) {
  return getPlotDefinition(type)?.Component;
}
