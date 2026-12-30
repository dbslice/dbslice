// Mount three fixed boards in the flow of the report. One filter connects
// the metadata and profiles. The model always shows the case cited in the text.

import { Context, Dataset } from "../../../build/dbslice.js";
import {
  rows, property, layout, axes, scatterLayout, profiles, profileLayout,
} from "../standalone/stator.js";

const context = new Context();
const dataset = new Dataset({ data: rows });
dataset.applyOptions();
context.addDataset(dataset);
const filter = dataset.createFilter();
context.addFilter(filter);

// Only the last board uses WebGL. Keeping the context canvas in its frame
// lets the browser scroll the canvas and the model's interaction area together.
const modelFrame = document.querySelector(".model");
modelFrame.append(context.sharedState.services.renderer.domElement);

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
context.resizeCanvas();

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
  model.controls.saveState();
  const reset = document.querySelector("#reset");
  reset.disabled = false;
  reset.addEventListener("click", () => model.controls.reset());
}

function mountBoard(targetId, plotHeight, components) {
  const target = document.getElementById(targetId);
  const frame = target.parentElement;
  const board = context.addBoardFromJson({
    position: { targetId },
    options: { fixed: true, downloadIcon: false },
    boxes: components.map(component => ({
      options: { fixed: true, componentMargin: zeroMargin },
      component,
    })),
  });

  // Reflow the pair on narrow pages without remounting plots or resetting the brush.
  function fit() {
    const width = frame.clientWidth;
    const stacked = width < 720;
    const gap = 20;
    const columns = stacked ? 1 : components.length;
    const rows = stacked ? components.length : 1;
    const height = Math.min(plotHeight, Math.max(280, Math.round(width * 0.64)));
    board.width = width;
    board.height = rows * height + (rows - 1) * gap;
    target.style.width = width + "px";
    target.style.height = board.height + "px";
    board.boxes.forEach((box, index) => {
      box.width = (width - (columns - 1) * gap) / columns;
      box.height = height;
      box.x = stacked ? 0 : index * (box.width + gap);
      box.y = stacked ? index * (height + gap) : 0;
    });
  }

  fit();
  board.make();
  const observer = new ResizeObserver(() => {
    if (frame.clientWidth !== board.width) {
      fit();
      if (frame === modelFrame) {
        context.resizeCanvas();
      }
      board.update();
    }
  });
  observer.observe(frame);

  // Normal wheel movement scrolls the report, including over a zoomable plot.
  frame.addEventListener("wheel", event => {
    if (!event.shiftKey) {
      event.stopPropagation();
    }
  }, { capture: true, passive: true });

  return board.boxes.map(box => box.component);
}
