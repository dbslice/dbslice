// Host one portable figure. The host owns its original population and selection.
//
// mountFigure validates a parsed definition, draws into a host-supplied element
// and returns reset and destroy controls. Every mount has independent state.

import { extent, rollups } from "d3v7";
import { rankCorrelations } from "../filters/rankCorrelations.js";
import {
  BarChartRenderer, HistogramRenderer, LineSeriesRenderer, ScatterRenderer,
} from "../renderers/index.js";
import { validateFigure } from "./readFigure.js";
import { figureStyle } from "./figureStyle.js";

const svgNS = "http://www.w3.org/2000/svg";

export function mountFigure(element, definition, { readAsset } = {}) {
  validateFigure(definition);
  const { id, type, data, layout = {}, state = {} } = definition;
  const doc = element.ownerDocument;
  const panel = doc.createElement("figure");
  panel.className = "dbslice-figure";
  panel.dataset.figureId = id;
  panel.setAttribute("aria-label", layout.title || id);

  function append(parent, tag, className) {
    const child = doc.createElement(tag);
    if (className) {
      child.className = className;
    }
    parent.append(child);
    return child;
  }

  append(panel, "style").textContent = figureStyle;
  const heading = append(panel, "div", "figure-head");
  append(heading, "span", "figure-title").textContent = layout.title || "";
  const actions = append(heading, "div", "figure-actions");
  function button(label, onClick) {
    const control = append(actions, "button");
    control.type = "button";
    control.textContent = label;
    control.onclick = onClick;
    return control;
  }

  if (type === "GLTFViewer") {
    element.append(panel);
    const reset = button("Reset view", null);
    const area = append(panel, "div", "figure-model");
    const view = mountModel(panel, area, reset, definition, readAsset);
    reset.onclick = view.reset;
    return view;
  }

  const svg = doc.createElementNS(svgNS, "svg");
  const group = doc.createElementNS(svgNS, "g");
  svg.append(group);
  panel.append(svg);

  const histogram = type === "MetaDataHistogram";
  const counts = type === "MetaDataBarChart";
  const correlations = type === "MetaDataRankCorrBarChart";
  const margin = { top: 26, right: 24, bottom: 40, left: 48 };
  let bars;
  let fullExtent;
  if (counts || correlations) {
    bars = collectBars(type, data);
    margin.left = 12;
    margin.top = 8;
  } else if (histogram) {
    fullExtent = extent(data.items, row => row[data.property]);
  }
  group.setAttribute("transform", `translate(${margin.left},${margin.top})`);
  const savedRange = state.range ?? [];
  const savedKeys = state.selectedKeys ?? [];
  let range = savedRange;
  let keys = new Set(savedKeys);
  let renderer;
  let destroyed = false;
  let count;
  let ids;
  let clear;
  let restore;

  if (histogram || counts) {
    if (savedRange.length || savedKeys.length) {
      restore = button(histogram ? "Saved range" : "Saved categories", reset);
    }
    clear = button(histogram ? "All cases" : "All categories", () => {
      range = [];
      keys.clear();
      draw();
    });
    const cases = append(panel, "details");
    const summary = append(cases, "summary");
    count = append(summary, "output");
    ids = append(cases, "div", "figure-ids");
  } else if (!correlations) {
    button("Reset zoom", reset);
  }
  if (!layout.title && !actions.childElementCount) {
    heading.remove();
  }

  function createRenderer() {
    if (histogram) {
      return new HistogramRenderer({
        element: group,
        onBrush(event) {
          range = event.range;
          draw();
        },
      });
    }
    if (counts) {
      return new BarChartRenderer({
        element: group,
        onSelect(key) {
          if (keys.has(key)) {
            keys.delete(key);
          } else {
            keys.add(key);
          }
          draw();
        },
      });
    }
    if (correlations) {
      return new BarChartRenderer({ element: group });
    }
    if (type === "MetaDataScatter") {
      return new ScatterRenderer({ element: group });
    }
    return new LineSeriesRenderer({ element: group });
  }

  function showSelection(selected) {
    count.textContent = `${selected.length} of ${data.items.length} cases`;
    ids.textContent = selected.length
      ? selected.map(row => JSON.stringify(row.itemId)).join(", ")
      : "No matching cases";
    clear.setAttribute("aria-pressed", !range.length && !keys.size);
    if (restore) {
      const saved = histogram
        ? range[0] === savedRange[0] && range[1] === savedRange[1]
        : keys.size === savedKeys.length && savedKeys.every(key => keys.has(key));
      restore.setAttribute("aria-pressed", saved);
    }
  }

  function draw() {
    if (destroyed) {
      return;
    }
    const width = svg.clientWidth - margin.left - margin.right;
    if (width <= 0) {
      return;
    }

    let height;
    if (bars) {
      const rowHeightPx = 36;
      height = Math.max(94, bars.length * rowHeightPx);
    } else {
      const preferredHeight = width * 0.43;
      height = Math.min(308, Math.max(200, preferredHeight));
    }
    svg.setAttribute("height", height + margin.top + margin.bottom);

    const tickSpacingPx = 58;
    const maxTicks = Math.max(1, Math.floor(width / tickSpacingPx));
    const xTickNumber = Math.min(layout.xTickNumber ?? maxTicks, maxTicks);
    const frame = {
      width,
      height,
      layout: { ...layout, margin, xTickNumber },
    };

    if (histogram) {
      const { items, property } = data;
      const selected = range.length
        ? items.filter(row => range[0] <= row[property] && row[property] <= range[1])
        : items;
      renderer.update({ ...frame, items: selected, property, fullExtent, range });
      showSelection(selected);
    } else if (counts) {
      // Keep every count available while a category selection is active.
      renderer.update({ ...frame, bars, selectedKeys: keys });
      const selected = keys.size
        ? data.items.filter(row => keys.has(row[data.property]))
        : data.items;
      showSelection(selected);
    } else if (correlations) {
      renderer.update({ ...frame, bars, mode: "correlation" });
    } else {
      renderer.update({ ...frame, ...data });
    }
  }

  function reset() {
    if (destroyed) {
      return;
    }
    range = savedRange;
    keys = new Set(savedKeys);
    if (!histogram && !counts && !correlations) {
      // Zoom is local to the scatter or profile renderer.
      renderer.destroy();
      renderer = createRenderer();
    }
    draw();
  }

  const observer = new doc.defaultView.ResizeObserver(draw);
  function destroy() {
    if (!destroyed) {
      destroyed = true;
      observer.disconnect();
      renderer?.destroy();
      panel.remove();
    }
  }

  element.append(panel);
  try {
    renderer = createRenderer();
    draw();
    observer.observe(panel);
  } catch (error) {
    destroy();
    throw error;
  }
  return { element: panel, reset, destroy };
}

// A note can be closed or redrawn while its attachment or viewer is loading.
// Only the live mount may append a canvas or report an error.
function mountModel(panel, area, resetButton, definition, readAsset) {
  const { data, layout = {}, id } = definition;
  const controller = new AbortController();
  const { signal } = controller;
  let viewer;
  resetButton.disabled = true;
  area.textContent = "Loading " + data.url.split("/").pop() + "…";

  function showError(error) {
    if (signal.aborted) {
      return;
    }
    resetButton.disabled = true;
    area.setAttribute("role", "alert");
    area.textContent = "Cannot display " + data.url + ". " + error.message;
    const doc = area.ownerDocument;
    const details = doc.createElement("details");
    const summary = doc.createElement("summary");
    summary.textContent = "Figure definition";
    const code = doc.createElement("pre");
    code.textContent = JSON.stringify(definition, null, 2);
    details.append(summary, code);
    area.append(details);
  }

  async function load() {
    try {
      if (!readAsset) {
        throw new Error("The host must supply a readAsset function.");
      }
      const [bytes, { createGLBView }] = await Promise.all([
        readAsset(data.url, signal),
        import("../webgl.js"),
      ]);
      if (signal.aborted) {
        return;
      }
      area.textContent = "";
      viewer = await createGLBView(area, bytes, {
        ...layout, label: layout.title || id, signal, onError: showError,
      });
      resetButton.disabled = false;
    } catch (error) {
      showError(error);
    }
  }

  return {
    element: panel,
    ready: load(),
    reset() {
      viewer?.reset();
    },
    destroy() {
      controller.abort();
      panel.remove();
    },
  };
}

function collectBars(type, data) {
  const { items, property, inputProperties, outputProperty } = data;
  if (type === "MetaDataBarChart") {
    const counts = rollups(items, rows => rows.length, row => row[property]);
    return counts.map(([key, value]) => ({ key, value }));
  }
  const sorted = items.slice().sort((a, b) => b[outputProperty] - a[outputProperty]);
  return rankCorrelations(sorted, inputProperties, outputProperty);
}
