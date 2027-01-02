// Resolve saved plot types, generated children and choices for a dataset.
//
// sourcePlots finds compatible definitions without loading any data.
// sourcePlotSpec builds a declaration for the chosen result and controls.

import { Source, sourceData } from "../core/model/Source.js";
import * as Group from "./PlotGroup.js";
import * as TriMesh3D from "./TriMesh3D.js";
import * as GLTFViewer from "./GLTFViewer.js";
import * as LineSeries from "./LineSeries.js";
import * as LineSeriesGL from "./LineSeriesGL.js";
import * as Sliders from "./DimensionSliders.js";
import * as MetaDataBarChart from "./MetaDataBarChart.js";
import * as MetaDataButtons from "./MetaDataButtons.js";
import * as MetaDataRankCorrBarChart from "./MetaDataRankCorrBarChart.js";
import * as MetaDataScatter from "./MetaDataScatter.js";
import * as MetaDataHistogram from "./MetaDataHistogram.js";
import * as MetaDataTable from "./MetaDataTable.js";
import * as ExtractTilesViewer from "./ExtractTilesViewer.js";

export const plotDefinitions = Object.freeze([
  Group, TriMesh3D, GLTFViewer, LineSeries, LineSeriesGL, Sliders, ExtractTilesViewer,
  MetaDataHistogram, MetaDataBarChart, MetaDataScatter, MetaDataRankCorrBarChart, MetaDataTable,
  MetaDataButtons,
]);

const byType = new Map(plotDefinitions.map(definition => [definition.type, definition]));

export function getPlotDefinition(type) {
  return byType.get(type);
}

export function sourcePlots(source, dataset) {
  if (!source) {
    if (!dataset.series?.length) {
      return [];
    }
    return plotDefinitions.filter(plot => plot.sourceType === LineSeries.sourceType);
  }
  const { dimensions } = sourceData(source);
  return plotDefinitions.filter(({ sourceType, loadData, templateSchema }) => {
    if (!sourceType || sourceType !== source.type) {
      return false;
    }
    // A viewer loads one file. A group must supply a case to each child.
    if (loadData && !source.url && !templateSchema) {
      return false;
    }
    try {
      Source.checkBinding(source, { dataset, dimensions, loadData });
      return true;
    } catch (error) {
      if (error instanceof TypeError) {
        return false;
      }
      throw error;
    }
  });
}

export function sourcePlotSpec(definition, source, filterId, dimensions) {
  const { type, templateSchema } = definition;
  const data = sourceData(source, dimensions?.bindings);
  const title = source?.title ?? source?.id ?? definition.title;
  const icons = source?.url ? ["remove"] : ["pin", "remove"];
  const layout = { title, icons };
  if (source?.url) {
    return { type, data, layout };
  }
  if (templateSchema) {
    const sliders = dimensions?.sliders;
    const controls = sliders?.length ? Sliders.sliderSpec(sliders) : undefined;
    return Group.viewerGroupSpec({ viewer: { type, data }, filterId, layout, controls });
  }
  return { type, data: { filterId, ...data }, layout };
}

export function getPlotClasses() {
  return plotDefinitions.map(definition => definition.Component);
}

export function getComponentFromType(type) {
  return getPlotDefinition(type)?.Component;
}
