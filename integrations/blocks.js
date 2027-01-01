// Interpret dbslice fences and enumerate their local attachments.
//
// readBlock checks one fence before references to other sections are available.
// Only the original figure and trial board formats need translation.

import { checkSessionBlock } from "dbslice";
import { figureBoard, validateFigure } from "./figure-v1.js";

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const localFile = /^\.\/assets\/[a-z0-9][a-z0-9._ -]*\.(json|glb)$/i;

export function checkAttachment(url) {
  if (typeof url !== "string" || !localFile.test(url)) {
    throw new TypeError("Expected a local dataset or model in ./assets/ (.json or .glb).");
  }
}

export function assetPaths(block) {
  const paths = new Set();
  function add(url) {
    checkAttachment(url);
    paths.add(url);
  }
  function visit(plot) {
    if (plot.data?.url !== undefined) {
      add(plot.data.url);
    }
    const tiles = plot.data?.manifest?.tiles ?? plot.data?.tiles ?? [];
    for (const tile of tiles) {
      add(tile.url);
    }
    if (plot.ctrl) {
      visit(plot.ctrl);
    }
    plot.plots?.forEach(visit);
  }
  for (const dataset of block.datasets ?? []) {
    if (dataset.url !== undefined) {
      if (!/\.json$/i.test(dataset.url)) {
        throw new TypeError("Expected a local dataset in ./assets/ (.json).");
      }
      add(dataset.url);
    }
    for (const source of dataset.sources ?? []) {
      if (source.urlTemplate || source.derivedDataName) {
        throw new TypeError("Offline notes require explicit files or inline data.");
      }
      if (source.url) {
        add(source.url);
      }
    }
  }
  visit(block);
  return [...paths];
}

export function readBlock(source) {
  const block = JSON.parse(source);
  if (block?.type !== "Board" && block?.type !== "Context") {
    return validateFigure(block);
  }
  checkSessionBlock(block.data === undefined ? block : trialBoard(block));
  assetPaths(block);
  return block;
}

/** Only the first valid occurrence of an authored ID can contribute resources. */
export function* uniqueBlocks(sources) {
  const ids = new Set();
  for (const source of sources) {
    let block;
    try {
      block = readBlock(source);
    } catch {
      // The affected section displays the error and its original source.
      continue;
    }
    if (block.id !== undefined && ids.has(block.id)) {
      continue;
    }
    ids.add(block.id);
    yield block;
  }
}

export function asBoard(block) {
  if (block.type !== "Board") {
    return figureBoard(block);
  }
  if (!block.data) {
    return block;
  }
  const board = trialBoard(block);
  for (const plot of board.plots) {
    delete plot.state;
  }
  return board;
}

// The trial attached a single table to a board. Its range was a button preset,
// so the new filter starts clear. Only an explicit filterId linked two boards.
function trialBoard(block) {
  const { data, id, version, plots, type, ...extra } = block;
  if (version !== 1 || !data || typeof data !== "object" || !Array.isArray(plots) ||
      !plots.length || Object.keys(extra).length ||
      Object.keys(data).some(key => !["url", "filterId"].includes(key))) {
    throw new TypeError("Expected a version 1 trial board with data and plots.");
  }
  checkAttachment(data.url);
  if (!/\.json$/i.test(data.url)) {
    throw new TypeError("Expected a local dataset in ./assets/ (.json).");
  }
  const model = plots.length === 1 && plots[0].type === "GLTFViewer";
  if (model) {
    const [plot] = plots;
    const margin = { top: 0, right: 0, bottom: 0, left: 0 };
    const layout = { ...plot.layout, margin };
    return { type, id, layout: { height: 440 }, plots: [{ ...plot, layout }] };
  }
  const datasetId = "trial:" + data.url;
  const filterId = data.filterId === undefined ? "trial-board:" + id : data.filterId;
  return {
    type,
    id,
    datasets: [{ id: datasetId, url: data.url }],
    filters: [{ id: filterId, datasetId }],
    layout: { columns: plots.length, height: plots.length > 1 ? 320 : 390 },
    plots: plots.map(({ type, data, layout, ...rest }) => {
      const plot = { ...rest, type, data: { ...data, filterId } };
      if (type === "MetaDataScatter") {
        plot.layout = { ...layout, noAxesAutoScale: true };
      } else if (type === "LineSeries") {
        plot.layout = { ...layout, panZoom: false };
      } else if (layout) {
        plot.layout = layout;
      }
      return plot;
    }),
  };
}
