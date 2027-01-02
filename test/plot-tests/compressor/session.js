// A working comparison of the public compressor sample at one exit pressure.
//
// All boards share the same case filter. Only the plots that need
// external profiles or models read those files.

export function compressorSession({ dataset, config }) {
  const filterId = "cases";
  const profile = config.extracts.find(entry => entry.extractId === "stator_exit_line_Yp");
  const model = config.extracts.find(entry => entry.extractId === "stator_3d_surface");
  if (!profile || !model) {
    throw new Error("Choose the axial compressor stator sample with exit profiles and 3D models.");
  }

  const { x, y, z } = model.render.cameraDirection;
  // Lead the metadata table with the study's own inputs and outputs.
  const { primaryInputs, primaryOutputs } = config.dataset.context;
  const continuousProperties = [...new Set([
    ...primaryInputs, ...primaryOutputs, ...dataset.continuousProperties,
  ])];
  // Pressure is a numeric input with discrete operating points. Select in Pa, display kPa.
  const categoricalProperties = [...dataset.categoricalProperties, "pexit"];
  const pressures = {
    type: "MetaDataButtons",
    data: { filterId, property: "pexit" },
    layout: { selection: "single", allLabel: "All", valueScale: 0.001 },
    state: { selectedKeys: [128000] },
  };
  const sources = dataset.sources.map(source => {
    if (source.id === profile.extractId) {
      return { ...source, title: "Exit loss profiles", config: { cProperty: "Separation" } };
    }
    return source;
  });
  const colours = { colourMap: ["#236b9f", "#c56327", "#7756a4"] };
  const charts = [
    {
      type: "MetaDataHistogram",
      data: { filterId, property: "Yp_hub" },
      layout: { title: "Hub loss distribution", xLabel: "Hub loss (Yp_hub)", yLabel: "Cases" },
    },
    {
      type: "MetaDataScatter",
      data: { filterId, xProperty: "compound_lean", yProperty: "Yp_hub", cProperty: "Separation" },
      layout: {
        ...colours,
        title: "Hub loss by lean angle",
        xLabel: "Compound lean (°)",
        yLabel: "Hub loss (Yp_hub)",
        fillOpacity: 0.92,
        toolTipProperties: ["itemId"],
        toolTipXFormat: ".2f",
        toolTipYFormat: ".5f",
        noAxesAutoScale: true,
      },
    },
    {
      type: "LineSeries",
      data: { filterId, sourceId: profile.extractId },
      layout: {
        ...colours,
        title: "Exit loss profiles",
        icons: ["pin"],
        xLabel: "Exit loss (" + profile.xLabel + ")",
        yLabel: profile.yLabel,
        xRange: [-0.1, 0.6],
        yRange: [0, 1],
        lineWidth: 1.7,
        legendTitle: "Separation",
      },
    },
  ];
  const viewers = {
    type: "PlotGroup",
    data: { filterId },
    layout: { title: "Stator blades and exit plane", icons: ["pin"] },
    ctrl: {
      type: "GLTFViewer",
      position: { width: 224, height: 184 },
      data: { sourceId: model.extractId },
      layout: {
        title: "${itemId}",
        cameraDirection: [x, y, z],
        cameraUp: [0, 0, 1],
        cameraSync: true,
        highlightItems: true,
        margin: { top: 4, right: 6, bottom: 8, left: 6 },
      },
    },
  };
  const table = { type: "MetaDataTable", data: { filterId }, layout: { valueFormat: ".6~g" } };

  return {
    datasets: [{ ...dataset, sources, continuousProperties, categoricalProperties }],
    filters: [{ id: filterId, datasetId: dataset.id }],
    boards: [
      { id: "pressures", layout: { height: 54 }, plots: [pressures] },
      { id: "charts", layout: { columns: 3, height: 310 }, plots: charts },
      { id: "models", layout: { height: 424 }, plots: [viewers] },
      { id: "metadata", layout: { height: 340 }, plots: [table] },
    ],
  };
}
