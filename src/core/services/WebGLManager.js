// Share a lazy Three.js renderer across boards in one application window.
//
// WebGLManager redraws all visible plots in the same frame. A scissored draw
// in one pane alone would lose the other panes when the browser swaps buffers.

import * as THREE from "three";

export class WebGLManager {
  constructor({ window: win = globalThis.window } = {}) {
    this.window = win;
    this.boards = new Set();
    this._renderer = null;
    this.disposed = false;
    this.resize = this.resize.bind(this);
    this.requestRender = this.requestRender.bind(this);
  }

  get existingRenderer() {
    return this._renderer;
  }

  get renderer() {
    if (this.disposed) {
      throw new Error("The WebGL manager has been disposed.");
    }
    if (this._renderer) {
      return this._renderer;
    }

    const doc = this.window.document;
    const canvas = doc.createElement("canvas");
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      logarithmicDepthBuffer: true,
      stencil: true,
      antialias: true,
    });
    renderer.setScissorTest(true);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    canvas.className = "dbslice-canvas";
    if (!doc.getElementById("dbslice-canvas")) {
      canvas.id = "dbslice-canvas";
    }
    Object.assign(canvas.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "100%",
      height: "100%",
      zIndex: "var(--dbslice-canvas-z, 1)",
      pointerEvents: "none",
    });
    doc.body.append(canvas);
    this._renderer = renderer;
    this.window.addEventListener("resize", this.resize);
    // Scroll does not bubble. Capture it from the page and nested pane scrollers.
    this.window.addEventListener("scroll", this.requestRender, true);
    this.resize();
    return renderer;
  }

  register(board) {
    if (this.disposed) {
      throw new Error("The WebGL manager has been disposed.");
    }
    this.boards.add(board);
    board.sharedState.ownerDocument = this.window?.document;
    board.sharedState.events.webgl.render.manager = this;
    board.sharedState.services.scheduler.setWindow(this.window);
  }

  unregister(board, mounted) {
    this.boards.delete(board);
    board.sharedState.events.webgl.render.manager = null;
    if (mounted && this._renderer) {
      this.redraw();
    }
  }

  resize() {
    const renderer = this._renderer;
    if (!renderer) {
      return;
    }
    const { clientWidth, clientHeight } = renderer.domElement;
    const size = renderer.getSize(new THREE.Vector2());
    const ratio = this.window.devicePixelRatio;
    if (ratio === renderer.getPixelRatio() &&
        size.width === clientWidth && size.height === clientHeight) {
      return;
    }

    // Supply CSS pixels. The drawing buffer follows the window's pixel ratio.
    renderer.setDrawingBufferSize(clientWidth, clientHeight, ratio);
    this.requestRender();
  }

  requestRender() {
    if (!this._renderer) {
      return;
    }
    // The first live board's scheduler coalesces scroll and resize events.
    const [board] = this.boards;
    board?.sharedState.services.scheduler.markDirty();
  }

  redraw(source, value) {
    const renderer = this._renderer;
    if (!renderer || this.drawing) {
      return;
    }
    this.drawing = true;
    try {
      // Clear stale pixels left by a scroll or a removed plot before applying
      // the per-plot scissor and depth clears.
      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.setScissorTest(true);

      for (const board of this.boards) {
        const { events, services } = board.sharedState;
        const render = events.webgl.render;
        if (render === source) {
          render.draw(value);
        } else if (services.scheduler.takeRedraw()) {
          render.draw({ redraw: true });
        } else if (render.observers.some(entry => entry.data?.boxId)) {
          render.draw(true);
        }
      }
    } finally {
      this.drawing = false;
    }
  }

  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const board of this.boards) {
      this.unregister(board, false);
    }
    const renderer = this._renderer;
    if (renderer) {
      this.window.removeEventListener("resize", this.resize);
      this.window.removeEventListener("scroll", this.requestRender, true);
      renderer.domElement.remove();
      renderer.dispose();
      renderer.forceContextLoss();
      this._renderer = null;
    }
  }
}
