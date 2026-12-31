// Look up plot classes by the stable type each class declares for saved boards.
//
// getPlotClasses reads the class references on demand because PlotGroup uses
// this registry for its own children. getComponentFromType resolves a saved type.

import { PlotGroup } from "./PlotGroup.js";
import { TriMesh3D } from "./TriMesh3D.js";
import * as GLTFViewer from "./GLTFViewer.js";
import { LineSeries } from "./LineSeries.js";
import { LineSeriesGL } from "./LineSeriesGL.js";
import { DimensionSliders } from "./DimensionSliders.js";
import { MetaDataBarChart } from "./MetaDataBarChart.js";
import { MetaDataRankCorrBarChart } from "./MetaDataRankCorrBarChart.js";
import { MetaDataScatter } from "./MetaDataScatter.js";
import * as MetaDataHistogram from "./MetaDataHistogram.js";
import { ExtractTilesViewer } from "./ExtractTilesViewer.js";

export function getPlotClasses() {
  return [
    PlotGroup,
    TriMesh3D,
    GLTFViewer.Component,
    LineSeries,
    LineSeriesGL,
    DimensionSliders,
    MetaDataBarChart,
    MetaDataRankCorrBarChart,
    MetaDataScatter,
    MetaDataHistogram.Component,
    ExtractTilesViewer,
  ];
}

export function getComponentFromType(type) {
  if (!type) {
    return;
  }
  return getPlotClasses().find((PlotClass) => PlotClass.componentType === type);
}
