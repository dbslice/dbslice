// Bind a checked plot declaration to its data and build an ordinary Box.
//
// createSessionBox constructs the persistent tree. PlotGroup creates its
// temporary viewers only after it has a live selection on a mounted board.

import { Box } from "../Box.js";
import { getPlotDefinition } from "../../plot/getComponentFromType.js";
import { filterPlotDefinitions } from "../../plot/filterPlots.js";
import { validatePlot } from "../../plot/validatePlot.js";
import { prepareDataset } from "./sessionDataset.js";

const metadata = new Map(Object.values(filterPlotDefinitions).map(
  entry => [entry.componentType, entry.dataNeeded]
));

function checkProperties(filter, plot) {
  for (const field of metadata.get(plot.type)) {
    const value = plot.data[field.name];
    if (value === undefined || field.name === "cProperty") {
      // A scatter colour can also come from a continuous coordinate.
      continue;
    }
    const properties = filter[field.type + "Properties"];
    for (const name of field.array ? value : [value]) {
      if (!properties.includes(name)) {
        throw new TypeError(`Expected a ${field.type} property "${name}" on filter "${filter.id}".`);
      }
    }
  }
}

function linkedProfiles(definition, plot, dataset) {
  const { data, layout = {} } = plot;
  const series = data.series ?? dataset.series;
  if (!series) {
    throw new TypeError(`Missing series for ${plot.type} on dataset "${dataset.id}".`);
  }
  const resolved = { ...data, series };
  if (!data.series && dataset.spec) {
    // Shared samples were validated once on the dataset. Only combinations
    // with this plot's layout, such as averaging, still need checking.
    definition.validate({ data: resolved, layout });
    return resolved;
  }
  validatePlot(definition, { data: resolved, layout });
  const ids = new Set(dataset.data.map(row => row.itemId));
  for (const profile of series) {
    if (!ids.has(profile.itemId)) {
      throw new TypeError(`Unknown profile itemId "${profile.itemId}" on dataset "${dataset.id}".`);
    }
  }
  return resolved;
}

export async function createSessionBox(plot, resources, assets) {
  const { type, data = {}, layout = {}, state = {}, ctrl, plots = [] } = plot;
  const definition = getPlotDefinition(type);
  let filter = resources.filters.get(data.filterId);
  const dataset = resources.datasets.get(filter?.datasetId);
  if (filter && !dataset) {
    throw new TypeError(`Missing dataset for filter "${filter.id}".`);
  }
  let resolved = data;
  if (metadata.has(type)) {
    if (data.items) {
      // Anonymous inline tables are local to this plot. Never publish their
      // dataset or filter in the context, even when saving the session.
      const table = { id: "inline", items: data.items };
      if (type === "MetaDataBarChart") {
        table.categoricalProperties = [data.property];
      }
      filter = (await prepareDataset(table)).createFilter();
    } else {
      definition.validate({ data: { ...data, items: dataset.data }, layout, state });
    }
    checkProperties(filter, plot);
    resources.selections.collect(filter, data.property, state);
  } else if (type === "LineSeries" || type === "LineSeriesGL") {
    if (filter) {
      resolved = linkedProfiles(definition, plot, dataset);
    }
  } else if (type === "GLTFViewer" || type === "TriMesh3D" || type === "ExtractTilesViewer") {
    resolved = await assets.resolve(plot);
  } else if (ctrl && typeof assets.readAsset !== "function") {
    throw new TypeError("A PlotGroup template requires a host readAsset function.");
  }

  const component = new definition.Component({
    data: resolved,
    layout: structuredClone(layout),
    itemId: data.itemId,
    inlineFilter: data.items ? filter : undefined,
    ctrl: structuredClone(ctrl),
    sessionAssets: ctrl ? assets : undefined,
  });
  const box = new Box({
    width: 300,
    height: 250,
    ...plot.position,
    autoLayout: type === "PlotGroup" && plots[0]?.position?.x === undefined,
    component,
  });
  box.spec = plot;
  box.specFilter = filter;
  for (const child of plots) {
    box.addBox(await createSessionBox(child, resources, assets));
  }
  return box;
}
