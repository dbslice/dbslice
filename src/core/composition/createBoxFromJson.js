import { Box } from "../Box.js";
import { getComponentFromType } from "../../plot/getComponentFromType.js";

function createBoxFromJson(boxJson) {
  const position = boxJson.position || { x: 0, y: 0, width: 250, height: 250 };
  const options = boxJson.options || {};
  const comp = boxJson.component;
  const layout = comp.layout || {};
  const data = comp.data || null;
  const fetchData = comp.fetchData || null;
  const type = comp.type;
  const ctrl = comp.ctrl || null;
  const componentClass = getComponentFromType(type);
  const component = new componentClass({ layout, data, fetchData, type, ctrl, itemId: comp.itemId });
  return new Box({ ...position, ...options, component });
}

export { createBoxFromJson };
