// Look up plot classes by the stable type each class declares for saved boards.
//
// getPlotClasses reads the class references on demand because PlotGroup uses
// this registry for its own children. getComponentFromType resolves a saved type.

import { PlotGroup } from "./PlotGroup.js";
import * as TriMesh3D from "./TriMesh3D.js";
import * as GLTFViewer from "./GLTFViewer.js";
import * as LineSeries from "./LineSeries.js";
import * as LineSeriesGL from "./LineSeriesGL.js";
import { DimensionSliders } from "./DimensionSliders.js";
import * as MetaDataBarChart from "./MetaDataBarChart.js";
import * as MetaDataRankCorrBarChart from "./MetaDataRankCorrBarChart.js";
import * as MetaDataScatter from "./MetaDataScatter.js";
import * as MetaDataHistogram from "./MetaDataHistogram.js";
import * as ExtractTilesViewer from "./ExtractTilesViewer.js";

export function getPlotClasses() {
  return [
    PlotGroup,
    TriMesh3D.Component,
    GLTFViewer.Component,
    LineSeries.Component,
    LineSeriesGL.Component,
    DimensionSliders,
    MetaDataBarChart.Component,
    MetaDataRankCorrBarChart.Component,
    MetaDataScatter.Component,
    MetaDataHistogram.Component,
    ExtractTilesViewer.Component,
  ];
}

export function getComponentFromType(type) {
  if (!type) {
    return;
  }
  return getPlotClasses().find((PlotClass) => PlotClass.componentType === type);
}
