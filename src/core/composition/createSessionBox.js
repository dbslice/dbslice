// Assemble a checked plot and its persistent children before publishing the board.
//
// Each definition prepares the inputs for its component. The original declaration
// remains available for export even when a host supplies different runtime data.

import { Box } from "../Box.js";
import { getPlotDefinition } from "../../plot/getComponentFromType.js";

export async function createSessionBox(plot, resources, assets, collectSelection) {
  assets.signal.throwIfAborted();
  const { type, position, ...inputs } = plot;
  const { plots, ...declaration } = inputs;
  const definition = getPlotDefinition(type);
  const prepared = definition.prepareInputs?.(inputs, resources) ?? inputs;
  const selection = definition.filterSelection?.(inputs);
  if (selection) {
    collectSelection(prepared.filter, selection);
  }

  if (inputs.ctrl && typeof assets.readAsset !== "function") {
    throw new TypeError("A controller template requires a host readAsset function.");
  }
  const data = definition.loadData
    ? await assets.resolve({ type, data: prepared.data })
    : prepared.data;
  const component = new definition.Component({
    ...prepared,
    data,
    layout: structuredClone(prepared.layout),
    spec: { type, ...declaration },
    sessionAssets: inputs.ctrl ? assets : undefined,
  });
  const box = Box.fromSpec({ position, plots }, component);
  for (const child of plots ?? []) {
    box.addBox(await createSessionBox(child, resources, assets, collectSelection));
  }
  return box;
}
