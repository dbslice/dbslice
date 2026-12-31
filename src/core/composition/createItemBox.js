// Instantiate a temporary child. Its owner retains the template for reopening.
//
// The component starts its own request on mount and cancels it when removed.

import { Box } from "../Box.js";
import { getComponentFromType } from "../../plot/getComponentFromType.js";

export function createItemBox(type, inputs, position) {
  const Component = getComponentFromType(type);
  if (!Component) {
    throw new TypeError(`Unknown controller plot type "${type}".`);
  }
  return new Box({
    x: 0,
    y: 0,
    width: position?.width,
    height: position?.height,
    component: new Component(inputs),
    persist: false,
  });
}
