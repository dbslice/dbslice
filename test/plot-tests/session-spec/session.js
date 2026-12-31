// Use the same session on an editable dashboard and in a document.
//
// Switching hosts saves the session as JSON, disposes both boards and
// restores them in a fresh Context. Only the host chooses embedded mode.

import { Context } from "../../../build/dbslice.js";
import {
  rows, property, layout, axes, scatterLayout, profiles, profileLayout,
} from "../standalone/stator.js";

const filterId = "cases";
const lowerLoss = [0.02, 0.04];
const session = {
  datasets: [{ id: "stator", items: rows, series: profiles(rows) }],
  filters: [{ id: filterId, datasetId: "stator" }],
  boards: [
    {
      id: "comparison",
      position: { width: 960, height: 360 },
      layout: { columns: 2, height: 320, gap: 16 },
      plots: [
        {
          type: "MetaDataHistogram",
          position: { x: 0, y: 0, width: 440, height: 340 },
          data: { filterId, property },
          layout: { ...layout, title: "Distribution of hub loss" },
          state: { range: lowerLoss },
        },
        {
          type: "MetaDataScatter",
          position: { x: 460, y: 0, width: 500, height: 340 },
          data: { filterId, ...axes },
          layout: { ...scatterLayout, title: "Hub loss by lean angle" },
        },
      ],
    },
    {
      id: "profiles",
      position: { width: 960, height: 390 },
      layout: { height: 390 },
      plots: [{
        type: "LineSeries",
        data: { filterId },
        layout: { ...profileLayout, title: "Loss at the stator exit" },
      }],
    },
  ],
};

let context;
const output = document.querySelector("output");
const buttons = document.querySelectorAll(".controls button");

async function show(mode) {
  for (const button of buttons) {
    button.disabled = true;
  }
  const spec = context ? JSON.stringify(context.toSpec()) : session;
  context?.dispose();
  context = new Context();
  const boards = await context.addSessionFromSpec(spec, { embedded: mode === "embedded" });
  for (const board of boards) {
    board.make(document.getElementById(board.specId));
  }

  const filter = context.getFilter(filterId);
  const update = ({ itemIds }) => {
    output.textContent = itemIds.length + " of " + rows.length + " cases";
  };
  update(filter.itemIdsInFilter.state);
  filter.itemIdsInFilter.subscribe(update);

  for (const button of buttons) {
    button.disabled = false;
    if (button.dataset.mode) {
      button.setAttribute("aria-pressed", button.dataset.mode === mode);
    }
  }
}

function select(range) {
  const filter = context.getFilter(filterId);
  const dimId = filter.continuousProperties.indexOf(property);
  filter.requestSetContinuousFilterRange.state = { dimId, range, brushing: false };
}

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => show(button.dataset.mode));
}
document.querySelector("#lower").addEventListener("click", () => select(lowerLoss));
document.querySelector("#all").addEventListener("click", () => select([]));
window.addEventListener("pagehide", event => {
  if (!event.persisted) {
    context?.dispose();
  }
});
await show("dashboard");
