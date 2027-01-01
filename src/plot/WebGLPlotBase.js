// Draw one plot's Three.js scene on the shared canvas and size its SVG overlay.
//
// WebGLPlotBase owns the scene, camera and local controls. The context supplies
// the renderer. Each board render pass calls renderScene() in box order.

import * as d3 from "d3v7";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Plot } from "./Plot.js";

export class WebGLPlotBase extends Plot {
  constructor(options = {}) {
    super(options);

    this.scene = null;
    this.camera = null;
    this.cameraLight = null;

    this.controls = null;
    this._controlHandlers = null;
    this._activeController = false;
    this._lastSharedCamera = null;

    this.renderer = null;
    this.overlay = null;
    this.renderObserverId = null;
  }

  createPlotArea() {
    this.addPlotAreaDiv();

    const container = d3.select(this.element);
    this.overlay = container
      .append("svg")
      .attr("class", "svg-overlay")
      .style("position", "absolute")
      .style("pointer-events", "none");
    this.updatePlotAreaSize();
  }

  updatePlotAreaSize() {
    super.updatePlotAreaSize();
    this.resizeCamera();
    if (!this.overlay) {
      return;
    }

    // The overlay extends into the side and bottom margins for axes and labels.
    this.overlay
      .style("top", `${this.plotAreaTop}px`)
      .style("left", `${this.plotAreaLeft - this.marginTotal.left}px`)
      .attr("width", this.plotAreaWidth + this.marginTotal.left + this.marginTotal.right)
      .attr("height", this.plotAreaHeight + this.marginTotal.bottom);
  }

  initBindings() {
    super.initBindings();
    this.renderer = this.contextServices?.renderer ?? null;

    // The board uses boxId to follow the drawing order when boxes are raised.
    const renderEvent = this.boardEvents?.webgl?.render ?? null;
    if (renderEvent && this.renderObserverId === null) {
      const subscriptionId = renderEvent.subscribeWithData?.({
        observer: this.renderScene.bind(this),
        data: { boxId: this.boxId },
      });
      if (subscriptionId != null) {
        this.renderObserverId = subscriptionId;
        this.subscriptions.push({ observable: renderEvent, id: subscriptionId });
      }
    }

    this.ensureScene();
    this.ensureCamera();
    this.ensureControls();

    if (this.itemId != null) {
      const filterId = this.layout.filterId ?? this.fetchData?.filterId ?? this.data?.filterId;
      this.bindHighlight({ filterId });
    }
  }

  ensureScene() {
    if (this.scene) {
      return;
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe0e0e0);
    const ambient = new THREE.AmbientLight(0xffffff, 0.35);
    this.scene.add(ambient);
  }

  highlightItems(ids = this.highlightedItemIds) {
    const container = d3.select(this.element);
    if (!ids.includes(this.itemId)) {
      container.style("outline-width", "0px");
      return;
    }

    container
      .style("outline-style", "solid")
      .style("outline-color", "red")
      .style("outline-width", "4px")
      .style("outline-offset", "0px")
      .raise();
  }

  /**
   * Both camera setup and controls read this view. A plot that needs data bounds
   * to choose its projection can return null until updateContent() has those bounds.
   */
  getCameraSpec(type = "perspective") {
    if (type === "ortho") {
      return {
        type: "ortho",
        near: 0.0001,
        far: 1e6,
        position: [0, 0, 10],
        lookAt: [0, 0, 0],
        zoom: 1,
        addLight: false,
      };
    }

    return {
      type: "perspective",
      fov: 60,
      near: 0.01,
      far: 10000,
      position: [0, 0, 2],
      lookAt: [0, 0, 0],
      zoom: 1,
      addLight: true,
    };
  }

  ensureCamera() {
    if (this.camera) {
      return;
    }

    const spec = this.getCameraSpec();
    if (!spec) {
      return;
    }

    // resizeCamera() sets the final frustum or aspect ratio for this plot.
    if (spec.type === "ortho") {
      this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, spec.near, spec.far);
    } else {
      this.camera = new THREE.PerspectiveCamera(spec.fov, 1, spec.near, spec.far);
    }

    this.camera.position.fromArray(spec.position);
    if (spec.up) {
      this.camera.up.fromArray(spec.up);
    }
    this.camera.lookAt(...spec.lookAt);
    this.camera.zoom = spec.zoom ?? 1;
    this.resizeCamera();

    if (spec.addLight) {
      this.cameraLight = new THREE.DirectionalLight(0xffffff, 1);
      this.cameraLight.position.set(0, 0, 1);
      this.camera.add(this.cameraLight);
      this.scene.add(this.camera);
    }
  }

  resizeCamera() {
    const camera = this.camera;
    if (!camera) {
      return;
    }

    // Use the full plot size even when clipped. Keep both dimensions positive
    // while the plot is being laid out so the projection remains invertible.
    const widthCss = Math.max(1e-6, this.plotAreaWidth);
    const heightCss = Math.max(1, this.plotAreaHeight);
    if (camera.isOrthographicCamera) {
      camera.left = -widthCss / 2;
      camera.right = widthCss / 2;
      camera.top = heightCss / 2;
      camera.bottom = -heightCss / 2;
    } else {
      camera.aspect = widthCss / heightCss;
    }
    camera.updateProjectionMatrix();
  }

  ensureControls() {
    if (this.controls || !this.camera) {
      return;
    }
    const plotElement = this.plotAreaSel.node();
    if (!plotElement) {
      return;
    }

    // Orbit gestures belong to this plot. Keep them from moving the enclosing board.
    d3.select(plotElement)
      .on(
        "pointerdown.orbit wheel.orbit",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
        },
        { passive: false }
      )
      .on("pointermove.orbit pointerup.orbit pointercancel.orbit contextmenu.orbit", (event) => {
        event.stopPropagation();
      });

    const controls = new OrbitControls(this.camera, plotElement);
    this.controls = controls;
    controls.target.fromArray(this.getCameraSpec().lookAt);
    this.configureControls(controls);
    controls.update();

    // Every change event updates this plot. Only a local gesture publishes to the group.
    this._controlHandlers = {
      start: () => {
        this._activeController = true;
      },
      end: () => {
        this._activeController = false;
      },
      change: () => {
        if (this._activeController && this.layout.cameraSync) {
          this.publishSharedCameraState();
        }
        this.onControlsChange();
        this.requestRender();
      },
    };

    for (const [type, handler] of Object.entries(this._controlHandlers)) {
      controls.addEventListener(type, handler);
    }
  }

  configureControls(controls) {}
  onControlsChange() {}

  publishSharedCameraState() {
    // Only PlotGroup initialises sharedCamera. Direct children of a board have no group.
    const group = this.plotGroupState;
    if (!this.layout.cameraSync || !group?.sharedCamera) {
      return;
    }

    group.sharedCamera = {
      position: this.camera.position.clone(),
      quaternion: this.camera.quaternion.clone(),
      up: this.camera.up.clone(),
      zoom: this.camera.zoom,
      target: this.controls.target.clone(),
    };
    this._lastSharedCamera = group.sharedCamera;
  }

  applySharedCameraState() {
    if (!this.layout.cameraSync || this._activeController) {
      return;
    }

    const snapshot = this.plotGroupState?.sharedCamera;
    if (!snapshot?.position || snapshot === this._lastSharedCamera) {
      return;
    }

    // Copy the view once per snapshot without firing another controls change
    // during the render pass.
    this._lastSharedCamera = snapshot;
    this.camera.position.copy(snapshot.position);
    this.camera.quaternion.copy(snapshot.quaternion);
    this.camera.up.copy(snapshot.up);
    this.camera.zoom = snapshot.zoom;
    this.controls?.target.copy(snapshot.target);

    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.onControlsChange();
  }

  requestRender() {
    if (!this.removed) {
      this.boardServices.scheduler?.markDirty();
    }
  }

  /** A mesh can change projection while keeping its scene and render subscription. */
  releaseCamera() {
    if (this._controlHandlers) {
      for (const [type, handler] of Object.entries(this._controlHandlers)) {
        this.controls.removeEventListener(type, handler);
      }
      d3.select(this.controls.domElement).on(".orbit", null);
      this._controlHandlers = null;
    }

    this._lastSharedCamera = null;
    this._activeController = false;
    this.controls?.dispose();
    this.controls = null;

    this.camera?.removeFromParent();
    this.camera = null;
    this.cameraLight = null;
  }

  remove() {
    super.remove();
    this.renderObserverId = null;

    this.releaseCamera();
    this.overlay?.remove();
    this.overlay = null;
    this.scene = null;
    this.renderer = null;
  }

  renderScene() {
    const renderer = this.renderer;
    if (!this.scene || !this.camera || !renderer) {
      return;
    }
    this.applySharedCameraState();

    const plotArea = this.plotAreaSel;
    if (plotArea.empty()) {
      return;
    }

    // DOM rectangles use CSS pixels measured from the top left of the browser viewport.
    const plotRect = plotArea.node().getBoundingClientRect();
    const canvasRect = renderer.domElement.getBoundingClientRect();
    const visible = intersection(plotRect, canvasRect);

    // A window-wide canvas sits outside the plot's scrolling ancestors.
    // Clip to each scrollport's inner bounds, excluding borders and scrollbars.
    const element = plotArea.node();
    const doc = element.ownerDocument;
    const win = doc.defaultView;
    if (win.getComputedStyle(element).visibility !== "visible") {
      return;
    }
    for (let parent = element.parentElement; parent && parent !== doc.body; parent = parent.parentElement) {
      const style = win.getComputedStyle(parent);
      const clipX = style.overflowX !== "visible";
      const clipY = style.overflowY !== "visible";
      if (!clipX && !clipY) {
        continue;
      }
      const rect = parent.getBoundingClientRect();
      if (clipX) {
        const left = rect.left + parent.clientLeft;
        visible.left = Math.max(visible.left, left);
        visible.right = Math.min(visible.right, left + parent.clientWidth);
      }
      if (clipY) {
        const top = rect.top + parent.clientTop;
        visible.top = Math.max(visible.top, top);
        visible.bottom = Math.min(visible.bottom, top + parent.clientHeight);
      }
    }
    if (visible.right <= visible.left || visible.bottom <= visible.top) {
      return;
    }

    renderer.setScissorTest(true);

    // Three.js takes CSS pixels from the canvas's bottom left and applies the
    // device pixel ratio. Keep the full viewport so scrolling preserves scale.
    renderer.setViewport(
      plotRect.left - canvasRect.left,
      canvasRect.bottom - plotRect.bottom,
      plotRect.width,
      plotRect.height
    );
    setScissor(renderer, canvasRect, visible);
    renderer.clear();
    renderer.render(this.scene, this.camera);

    // The shared canvas sits above the board. Clear both the scene background
    // and its geometry wherever a later box covers this plot. Foreground WebGL
    // plots draw their own scenes afterwards in the board's DOM order.
    if (this.layout.useStencil !== false) {
      this.clearCoveredPixels(visible, canvasRect);
    }
  }

  clearCoveredPixels(visible, canvasRect) {
    const renderer = this.renderer;
    const doc = this.ownerDocument;
    const board = doc.getElementById(this.boardId);
    const box = doc.getElementById(this.boxId);
    let cleared = false;
    for (const sibling of foregroundBoxes(box, board)) {
      const overlap = intersection(visible, sibling.getBoundingClientRect());
      if (overlap.right <= overlap.left || overlap.bottom <= overlap.top) {
        continue;
      }
      if (doc.defaultView.getComputedStyle(sibling).visibility !== "visible") {
        continue;
      }

      if (!cleared) {
        // Preserve the optional red mask used when diagnosing box order.
        const debug = this.layout.showStencilRects;
        renderer.setClearColor(debug ? 0xff0000 : 0x000000, debug ? 1 : 0);
        cleared = true;
      }
      setScissor(renderer, canvasRect, overlap);
      renderer.clearColor();
    }
    if (cleared) {
      renderer.setClearColor(0x000000, 0);
      setScissor(renderer, canvasRect, visible);
    }
  }
}

// A group clips its children. At each level only later siblings can occlude
// this branch, and the group's own rectangle already covers its descendants.
function* foregroundBoxes(box, board) {
  while (box && board.contains(box)) {
    for (let node = box.nextElementSibling; node; node = node.nextElementSibling) {
      if (node.classList.contains("board-box")) {
        yield node;
      }
    }
    box = box.parentElement.closest(".board-box");
  }
}

function intersection(a, b) {
  return {
    left: Math.max(a.left, b.left),
    right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

function setScissor(renderer, canvas, rect) {
  renderer.setScissor(
    rect.left - canvas.left,
    canvas.bottom - rect.bottom,
    rect.right - rect.left,
    rect.bottom - rect.top
  );
}
