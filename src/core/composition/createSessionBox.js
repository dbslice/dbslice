// Assemble a checked plot and its persistent children before publishing the board.
//
// Each definition prepares the inputs for its component. The original declaration
// remains available for export even when a host supplies different runtime data.

import { Box } from "../Box.js";
import { getPlotDefinition } from "../../plot/getComponentFromType.js";

export async function createSessionBox(plot, resources, collectSelection) {
  const { readAsset, signal } = resources;
  signal.throwIfAborted();
  const { type, position, ...inputs } = plot;
  const { plots, ...declaration } = inputs;
  const definition = getPlotDefinition(type);
  const template = inputs.ctrl && getPlotDefinition(inputs.ctrl.type);
  const prepared = definition.prepareInputs?.(inputs, resources, template) ?? inputs;
  const selection = definition.filterSelection?.(inputs);
  if (selection) {
    collectSelection(prepared.filter, selection);
  }

  // Static assets are ready on opening. Sources read on demand after mount.
  if (definition.loadData && !readAsset) {
    throw new TypeError(`A host readAsset function is required for ${type}.`);
  }
  const data = definition.loadData && !prepared.source
    ? await definition.loadData(prepared.data, readAsset, signal)
    : prepared.data;
  const component = new definition.Component({
    ...prepared,
    data,
    layout: structuredClone(prepared.layout),
    spec: { type, ...declaration },
  });
  const box = Box.fromSpec({ position, plots }, component);
  for (const child of plots ?? []) {
    box.addBox(await createSessionBox(child, resources, collectSelection));
  }
  return box;
}
