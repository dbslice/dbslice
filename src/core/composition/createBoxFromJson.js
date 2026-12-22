// Rebuild a static box subtree before board-box assigns its runtime IDs.
//
// createBoxFromJson resolves plot types and leaves controller children to PlotGroup.

import { Box } from "../Box.js";
import { getComponentFromType } from "../../plot/getComponentFromType.js";
import { loadPlotInputs } from "./plotInputs.js";

export function createBoxFromJson(boxJson) {
  const position = boxJson.position ?? { x: 0, y: 0, width: 250, height: 250 };
  const options = boxJson.options ?? {};
  const description = boxJson.component;
  let component = null;
  if (description != null) {
    const Component = getComponentFromType(description.type);
    if (!Component) {
      throw new TypeError(`Unknown plot type "${description.type}"`);
    }
    const { layout, data, fetchData, type, ctrl, itemId } = loadPlotInputs(description);
    if (ctrl && !getComponentFromType(ctrl.type)) {
      throw new TypeError(`Unknown controller plot type "${ctrl.type}"`);
    }
    component = new Component({ layout, data, fetchData, type, ctrl, itemId });
  }

  const box = new Box({ ...position, ...options, component });
  for (const child of boxJson.boxes ?? []) {
    box.addBox(createBoxFromJson(child));
  }
  return box;
}
