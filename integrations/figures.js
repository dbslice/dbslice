// Public entry point for existing single-figure callers.
//
// mountFigure preserves the version 1 API. Each caller owns its opening state,
// while figures on the same page share one lazy drawing surface.

import { WebGLManager } from "dbslice";
import { validateFigure } from "./figure-v1.js";
import { NoteSession } from "./noteSession.js";

export { readFigure, validateFigure } from "./figure-v1.js";

const windows = new WeakMap();

export function mountFigure(parent, definition, { readAsset } = {}) {
  validateFigure(definition);
  const win = parent.ownerDocument.defaultView;
  let host = windows.get(win);
  if (!host) {
    host = { webgl: new WebGLManager({ window: win }), count: 0 };
    windows.set(win, host);
  }
  host.count++;
  const note = new NoteSession({ webgl: host.webgl, readAsset });
  const view = note.mount(parent, definition);
  return {
    element: view.element,
    ready: view.ready,
    reset: () => view.reset(),
    destroy() {
      if (note.context.disposed) {
        return;
      }
      note.dispose();
      if (--host.count === 0) {
        host.webgl.dispose();
        windows.delete(win);
      }
    },
  };
}
