// Read the original single-figure format and adapt it to an embedded board.
//
// readFigure and validateFigure keep the version 1 restrictions on fields and
// attachments. The plot definitions check values and relationships between fields.
// figureBoard gives each validated figure its own plot and private selection.

import {
  GLTFViewer, LineSeries, MetaDataBarChart, MetaDataHistogram, MetaDataRankCorrBarChart,
  MetaDataScatter, validatePlot,
} from "dbslice";

const bars = ["title", "colour", "grid", "xLabel", "xTickNumber"];
const axes = [...bars, "yLabel", "yTickNumber"];
const curves = [...axes, "xRange", "yRange", "legend", "legendTitle", "legendFormat", "colourMap"];

// A version 1 note cannot supply shared filters, named sources or board options.
const formats = {
  MetaDataHistogram: {
    definition: MetaDataHistogram,
    data: ["property", "items"],
    layout: axes,
    state: ["range"],
  },
  MetaDataScatter: {
    definition: MetaDataScatter,
    data: ["xProperty", "yProperty", "cProperty", "items"],
    layout: curves,
  },
  MetaDataBarChart: {
    definition: MetaDataBarChart,
    data: ["property", "items"],
    layout: bars,
    state: ["selectedKeys"],
  },
  MetaDataRankCorrBarChart: {
    definition: MetaDataRankCorrBarChart,
    data: ["inputProperties", "outputProperty", "items"],
    layout: bars,
  },
  LineSeries: {
    definition: LineSeries,
    data: ["series"],
    layout: [...curves, "lineWidth"],
  },
  GLTFViewer: {
    definition: GLTFViewer,
    data: ["url", "itemId"],
    layout: ["title", "cameraDirection", "cameraUp"],
  },
};

export function readFigure(text) {
  if (typeof text !== "string") {
    throw new TypeError("Expected figure JSON as text.");
  }
  return validateFigure(JSON.parse(text));
}

export function validateFigure(figure) {
  fields(figure, "figure", ["version", "id", "type", "data", "layout", "state"]);
  const { version, id, type, data, layout = {}, state = {} } = figure;
  if (version !== 1) {
    throw new TypeError("Expected figure version 1.");
  }
  if (typeof id !== "string" || !id.trim()) {
    throw new TypeError("Expected a nonblank figure id.");
  }
  if (typeof type !== "string" || !type.trim()) {
    throw new TypeError("Unsupported figure type.");
  }
  if (!Object.hasOwn(formats, type)) {
    throw new TypeError(`Unsupported figure type ${JSON.stringify(type)}.`);
  }

  const format = formats[type];
  fields(data, "data", format.data);
  fields(layout, "layout", format.layout);
  fields(state, "state", format.state ?? []);
  validatePlot(format.definition, { data, layout, state });

  if (layout.legendFormat !== undefined && !/^\.[0-9]f$/.test(layout.legendFormat)) {
    throw new TypeError("Invalid value at layout.legendFormat.");
  }
  if (type === GLTFViewer.type) {
    const attachment = /^\.\/assets\/[a-zA-Z0-9][a-zA-Z0-9._ -]*\.[gG][lL][bB]$/;
    if (!attachment.test(data.url)) {
      throw new TypeError("Expected a local GLB path such as ./assets/model.glb at data.url.");
    }
  }

  // Board tables may carry extra metadata. A portable figure should include
  // only the columns the author intended to share.
  if (data.items) {
    let columns = ["itemId", data.property];
    if (type === MetaDataScatter.type) {
      columns = ["itemId", "label", data.xProperty, data.yProperty, data.cProperty];
    } else if (type === MetaDataRankCorrBarChart.type) {
      columns = ["itemId", ...data.inputProperties, data.outputProperty];
    }
    for (const [i, row] of data.items.entries()) {
      fields(row, `data.items[${i}]`, columns);
    }
  }
  return figure;
}

function fields(value, path, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`Expected an object at ${path}.`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`Expected a plain JSON object at ${path}.`);
  }
  for (const name of Reflect.ownKeys(value)) {
    if (typeof name !== "string" || !allowed.includes(name)) {
      throw new TypeError(`Unknown field ${path}.${String(name)}.`);
    }
    // validateFigure also accepts objects from application code. A getter
    // should never run in place of a measurement or a display option.
    const field = Object.getOwnPropertyDescriptor(value, name);
    if (!field.enumerable || field.value === undefined) {
      throw new TypeError(`Expected a JSON value at ${path}.${name}.`);
    }
  }
}

export function figureBoard(definition) {
  const { id, version, ...plot } = definition;
  const board = { type: "Board", id, plots: [plot] };
  const { type, data, layout } = plot;
  if (type === GLTFViewer.type) {
    // The model fills the box without reserving space for axes.
    plot.layout = { ...layout, margin: { top: 0, right: 0, bottom: 0, left: 0 } };
  }
  if (type === MetaDataBarChart.type || type === MetaDataRankCorrBarChart.type) {
    let rowCount;
    if (type === MetaDataBarChart.type) {
      const keys = data.items.map(row => row[data.property]);
      rowCount = new Set(keys).size;
    } else {
      rowCount = data.inputProperties.length;
    }
    // Keep the version 1 row spacing inside the board's inset and axis margins.
    const barsHeight = Math.max(94, rowCount * 36);
    const verticalMargins = 2 * 10 + 26 + 40;
    const titleHeight = layout?.title ? 24 : 0;
    board.layout = { height: barsHeight + verticalMargins + titleHeight };
  }
  return board;
}
