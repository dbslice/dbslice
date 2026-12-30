// Five linked SVG views with one local range and a set of separation categories.
//
// The page owns the source measurements, selects cases and computes summary
// values. Each renderer draws its supplied data and reports local gestures.

import {
  BarChartRenderer, HistogramRenderer, LineSeriesRenderer, ScatterRenderer,
} from "../../../build/renderers.js";
import {
  rows, categories, inputs, colourDomain, profiles, property, layout, axes,
  scatterLayout, countsLayout, rankLayout, profileLayout,
} from "./stator.js";

const margin = { top: 26, right: 24, bottom: 40, left: 48 };
const barMargin = { ...margin, left: 12, top: 8 };
const selection = document.querySelector("#selection");
const detail = document.querySelector("#detail");
const presets = { lower: [0.020, 0.040], wide: [0.020, 0.055], gap: [0.041, 0.047], clear: [] };
const buttons = document.querySelectorAll("[data-preset]");
const losses = rows.map((row) => row[property]);
const fullExtents = {
  compound_lean: [Math.min(...colourDomain), Math.max(...colourDomain)],
  [property]: [Math.min(...losses), Math.max(...losses)],
};
const caseButtons = new Map();
const selectedKeys = new Set();
let range = [];
let items = rows;
let counts = [];
let correlations = [];

function plotArea(id, inset = margin) {
  const svg = document.getElementById(id);
  const group = svg.querySelector("g");
  group.setAttribute("transform", `translate(${inset.left},${inset.top})`);
  return group;
}

const histogram = new HistogramRenderer({
  element: plotArea("histogram"),
  onBrush: (event) => selectRange(event.range, event.brushing),
});
const scatter = new ScatterRenderer({
  element: plotArea("scatter"),
  onHighlight: highlight,
});
const separation = new BarChartRenderer({
  element: plotArea("separation", barMargin),
  onSelect(key) {
    if (selectedKeys.has(key)) {
      selectedKeys.delete(key);
    } else {
      selectedKeys.add(key);
    }
    selectRange(range);
  },
});
const correlation = new BarChartRenderer({ element: plotArea("correlation", barMargin) });
const lines = new LineSeriesRenderer({
  element: plotArea("profiles"),
  onHighlight: highlight,
});

function frame(id, options, inset = margin) {
  const svg = document.getElementById(id);
  return {
    width: svg.clientWidth - inset.left - inset.right,
    height: svg.clientHeight - inset.top - inset.bottom,
    layout: { ...options, margin: inset },
  };
}

function draw() {
  histogram.update({
    ...frame("histogram", layout),
    items, property, fullExtent: fullExtents[property], range,
  });
  scatter.update({
    ...frame("scatter", scatterLayout),
    ...axes,
    items, fullExtents, colourDomain,
  });
  separation.update({
    ...frame("separation", countsLayout, barMargin),
    bars: counts, selectedKeys,
  });
  correlation.update({
    ...frame("correlation", rankLayout, barMargin),
    bars: correlations, mode: "correlation",
  });
  lines.update({
    ...frame("profiles", profileLayout),
    series: profiles(items), colourDomain,
  });
}

// The four inputs and hub loss have distinct values in this fixture. For
// untied observations Spearman's coefficient follows from the rank differences.
function rankBars(cases) {
  const n = cases.length;
  if (n < 2) {
    return [];
  }
  function ranks(name) {
    const ordered = cases.slice().sort((a, b) => a[name] - b[name]);
    return new Map(ordered.map((row, i) => [row.itemId, i]));
  }
  const output = ranks(property);
  const denominator = n * (n * n - 1);
  const bars = inputs.map((key) => {
    const input = ranks(key);
    let squared = 0;
    for (const { itemId } of cases) {
      squared += (input.get(itemId) - output.get(itemId)) ** 2;
    }
    // Subtract before dividing so opposite correlations of equal magnitude stay tied.
    return { key, value: (denominator - 6 * squared) / denominator };
  });
  return bars.sort((a, b) => Math.abs(a.value) - Math.abs(b.value));
}

function selectRange(next, brushing = false) {
  range = next;
  const [lower, upper] = range;
  const brushed = rows.filter((row) => {
    const value = row[property];
    return !range.length || (value != null && value >= lower && value <= upper);
  });
  // Match a board group, which counts cases before its own category filter.
  counts = categories.map((key) => ({
    key,
    value: brushed.filter((row) => row.Separation === key).length,
  }));
  items = brushed.filter((row) => !selectedKeys.size || selectedKeys.has(row.Separation));
  correlations = rankBars(items);

  const interval = range.length ? `${lower.toFixed(5)} – ${upper.toFixed(5)}` : "All values";
  const keys = selectedKeys.size ? "  ·  " + [...selectedKeys].join(", ") : "";
  selection.setAttribute("aria-live", brushing ? "off" : "polite");
  selection.textContent = `${items.length} of ${rows.length} cases  ·  ${interval}${keys}`;
  document.querySelector("#empty").hidden = items.length > 0;
  document.querySelector("#no-profiles").hidden = items.length > 0;
  document.querySelector("#no-ranks").hidden = items.length >= 2;
  for (const button of buttons) {
    const [min, max] = presets[button.dataset.preset];
    button.setAttribute("aria-pressed", min === lower && max === upper);
  }
  const selected = new Set(items.map((row) => row.itemId));
  for (const [id, button] of caseButtons) {
    button.hidden = !selected.has(id);
  }
  highlight([]);
  draw();
}

function highlight(ids) {
  histogram.highlightItems(ids);
  scatter.highlightItems(ids);
  lines.highlightItems(ids);
  for (const [id, button] of caseButtons) {
    button.classList.toggle("linked", ids.includes(id));
  }
  const row = items.find((item) => item.itemId === ids[0]);
  separation.highlightItems(row ? [row.Separation] : []);
  if (row) {
    detail.textContent = `${row.itemId}  ·  ${row.compound_lean.toFixed(3)}° lean  ·  ` +
      `${row[property].toFixed(8)} hub loss  ·  ${row.Separation}`;
  } else {
    detail.textContent = items.length
      ? "Hover or focus a case to see its measurements."
      : "Widen the brush or toggle a separation category to restore cases.";
  }
}

for (const button of buttons) {
  button.addEventListener("click", () => selectRange(presets[button.dataset.preset]));
}
for (const { itemId } of rows) {
  const button = document.createElement("button");
  button.textContent = itemId;
  button.addEventListener("mouseenter", () => highlight([itemId]));
  button.addEventListener("mouseleave", () => highlight([]));
  button.addEventListener("focus", () => highlight([itemId]));
  button.addEventListener("blur", () => highlight([]));
  button.addEventListener("click", () => highlight([itemId]));
  caseButtons.set(itemId, button);
  document.querySelector("#ids").append(button);
}

selectRange([]);
const resize = new ResizeObserver(draw);
for (const svg of document.querySelectorAll("figure svg")) {
  resize.observe(svg);
}
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    resize.disconnect();
    for (const renderer of [histogram, scatter, separation, correlation, lines]) {
      renderer.destroy();
    }
  }
});
