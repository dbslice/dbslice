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

  // Resolve the child loader once. The group supplies the per-item request
  // later, when it knows which cases are visible.
  const template = inputs.ctrl && getPlotDefinition(inputs.ctrl.type);
  if ((definition.loadData || template) && !assets.read) {
    throw new TypeError(`A host readAsset function is required for ${template?.type ?? type}.`);
  }
  const data = definition.loadData
    ? await definition.loadData(prepared.data, assets.read, assets.signal)
    : prepared.data;
  const component = new definition.Component({
    ...prepared,
    data,
    layout: structuredClone(prepared.layout),
    spec: { type, ...declaration },
    loadItem: template && ((data, signal) => template.loadData(data, assets.read, signal)),
  });
  const box = Box.fromSpec({ position, plots }, component);
  for (const child of plots ?? []) {
    box.addBox(await createSessionBox(child, resources, assets, collectSelection));
  }
  return box;
}
