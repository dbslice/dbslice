// Mount three embedded boards in the flow of the report. One filter connects
// the metadata and profiles. The model always shows the case cited in the text.

import { Context, Dataset } from "../../../build/dbslice.js";
import {
  rows, property, layout, axes, scatterLayout, profiles, profileLayout,
} from "../standalone/stator.js";

const context = new Context();
const dataset = new Dataset({ data: rows });
dataset.applyOptions();
context.addDataset(dataset, "stator");
const filter = context.getOrCreateFilter("cases", "stator");
window.addEventListener("pagehide", event => {
  if (!event.persisted) {
    context.dispose();
  }
});

const zeroMargin = { top: 0, right: 0, bottom: 0, left: 0 };
const filterId = filter.id;
mountBoard("comparison", 320, [
  {
    type: "MetaDataHistogram",
    data: { property, filterId },
    layout: { ...layout, title: "Distribution of hub loss" },
  },
  {
    type: "MetaDataScatter",
    data: { ...axes, filterId },
    layout: { ...scatterLayout, title: "Hub loss by lean angle" },
  },
]);

const [lines] = mountBoard("profiles", 390, [{
  type: "LineSeries",
  data: { series: profiles(rows) },
  layout: { ...profileLayout, filterId, panZoom: false },
}]);

const [model] = mountBoard("geometry", 440, [{
  type: "GLTFViewer",
  data: { url: "../markdown/assets/run_190.glb" },
  layout: { margin: zeroMargin, cameraDirection: [-1, 0.5, 0.5], cameraUp: [0, 0, 1] },
}]);

// Presets and free brushing both use the histogram's filter dimension.
const dimId = filter.continuousProperties.indexOf(property);
const ranges = { all: [], lower: [0.020, 0.040], higher: [0.047, 0.055] };
const buttons = document.querySelectorAll("button[data-group]");
for (const button of buttons) {
  button.addEventListener("click", () => {
    const range = ranges[button.dataset.group];
    filter.requestSetContinuousFilterRange.state = { dimId, range, brushing: false };
  });
}

const count = document.querySelector("#selection");
const empty = document.querySelector("#empty");
count.textContent = `${rows.length} of ${rows.length} cases`;
filter.itemIdsInFilter.subscribe(({ itemIds }) => {
  // The 29 profiles are already in memory. Retain each case's sample coordinates.
  const selected = new Set(itemIds);
  lines.data = { series: profiles(rows.filter(row => selected.has(row.itemId))) };
  lines.requestUpdate();
  count.textContent = `${selected.size} of ${rows.length} cases`;
  empty.hidden = selected.size > 0;

  const active = filter.continuousFilterSelectedRanges[dimId] ?? [];
  for (const button of buttons) {
    const [low, high] = ranges[button.dataset.group];
    button.setAttribute("aria-pressed", active[0] === low && active[1] === high);
  }
});

// The first update resolves after the board has framed the loaded model.
await model.update();
if (model.modelRoot) {
  const reset = document.querySelector("#reset");
  reset.disabled = false;
  reset.addEventListener("click", () => model.resetView());
}

function mountBoard(targetId, height, components) {
  const board = context.addBoardFromJson({
    options: {
      embedded: true,
      layout: { columns: components.length, minColumnWidth: 350, gap: 20, height },
    },
    boxes: components.map(component => ({ component })),
  });
  board.make(document.getElementById(targetId));
  return board.boxes.map(box => box.component);
}
