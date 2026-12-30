// D3 brush and zoom attach temporary listeners to the window during a drag.
//
// captureMouseDrag returns a cleanup function for an interrupted gesture. The
// mouseup handler identifies the owner if another view has since started a drag.

import * as d3 from "d3v7";

export function captureMouseDrag(event, namespace) {
  const view = d3.select(event.view);
  const mouseup = view.on(`mouseup.${namespace}`);
  return () => {
    if (mouseup && view.on(`mouseup.${namespace}`) === mouseup) {
      view.on(`mousemove.${namespace} mouseup.${namespace}`, null);
      if (namespace === "brush") {
        view.on("keydown.brush keyup.brush", null);
      }
      d3.dragEnable(event.view);
    }
  };
}
