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
    this.stencilRects = [];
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

    if (this.boardState?.embedded) {
      // Text and images above a model can move it without a scroll event or
      // a change to board width. Follow the surrounding document's reflow.
      const doc = this.ownerDocument;
      this._layoutObserver = new doc.defaultView.ResizeObserver(() => this.requestRender());
      const board = doc.getElementById(this.boardId);
      for (let parent = board.parentElement; parent; parent = parent.parentElement) {
        this._layoutObserver.observe(parent);
      }
    }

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
    controls.enableDamping = true;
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
      rotation: this.camera.rotation.clone(),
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

    // Copy the view once per snapshot. Calling controls.update() here could apply
    // local damping and fire another change event during the render pass.
    this._lastSharedCamera = snapshot;
    this.camera.position.copy(snapshot.position);
    this.camera.rotation.copy(snapshot.rotation);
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
    this._layoutObserver?.disconnect();
    this._layoutObserver = null;
    super.remove();
    this.renderObserverId = null;

    this.clearStencilRects();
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
    let visibleLeft = Math.max(plotRect.left, canvasRect.left);
    let visibleRight = Math.min(plotRect.right, canvasRect.right);
    let visibleTop = Math.max(plotRect.top, canvasRect.top);
    let visibleBottom = Math.min(plotRect.bottom, canvasRect.bottom);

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
        visibleLeft = Math.max(visibleLeft, left);
        visibleRight = Math.min(visibleRight, left + parent.clientWidth);
      }
      if (clipY) {
        const top = rect.top + parent.clientTop;
        visibleTop = Math.max(visibleTop, top);
        visibleBottom = Math.min(visibleBottom, top + parent.clientHeight);
      }
    }
    if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) {
      return;
    }

    this.refreshStencilRects(plotRect);
    renderer.setScissorTest(true);

    // Three.js takes CSS pixels from the canvas's bottom left and applies the
    // device pixel ratio. Keep the full viewport so scrolling preserves scale.
    renderer.setViewport(
      plotRect.left - canvasRect.left,
      canvasRect.bottom - plotRect.bottom,
      plotRect.width,
      plotRect.height
    );

    // The scissor limits both clearing and drawing to the visible part of the plot.
    renderer.setScissor(
      visibleLeft - canvasRect.left,
      canvasRect.bottom - visibleBottom,
      visibleRight - visibleLeft,
      visibleBottom - visibleTop
    );
    renderer.clear(true, true, true);
    renderer.render(this.scene, this.camera);
  }

  clearStencilRects() {
    this.stencilRects.forEach((uuid) => {
      const oldRect = this.scene.getObjectByProperty("uuid", uuid);
      if (!oldRect) {
        return;
      }
      oldRect.geometry?.dispose?.();
      oldRect.material?.dispose?.();
      this.scene.remove(oldRect);
    });
    this.stencilRects = [];
  }

  refreshStencilRects(plotRect) {
    this.clearStencilRects();
    if (this.layout?.useStencil === false) {
      return;
    }

    const overlaps = this.getOverlappingBoxesInClipSpace(plotRect);
    if (!overlaps.length) {
      return;
    }

    // The scissored clear resets stencil to zero. Only nearer boxes need a mask.
    // Unproject their corners using the latest controls position before the draw.
    this.camera.updateMatrixWorld();
    overlaps.forEach((rect) => {
      // In the [-1, 1] range, 0.02 extends the mask by 1% of the plot dimension.
      const margin = { left: 0.0, right: 0.02, top: 0.0, bottom: 0.02 };
      this.addStencilRect(
        {
          left: rect.left - margin.left,
          right: rect.right + margin.right,
          top: rect.top + margin.top,
          bottom: rect.bottom - margin.bottom,
        },
        1,
        !!this.layout?.showStencilRects
      );
    });
  }

  addStencilRect(rectClip, ref, colorWrite) {
    const geometry = new THREE.BufferGeometry();

    // The mask only writes to the stencil by default. All four corners can
    // share a normalised depth of 0.5 because depth testing is disabled.
    const cornersNdc = [
      new THREE.Vector3(rectClip.left, rectClip.top, 0.5),
      new THREE.Vector3(rectClip.right, rectClip.top, 0.5),
      new THREE.Vector3(rectClip.right, rectClip.bottom, 0.5),
      new THREE.Vector3(rectClip.left, rectClip.bottom, 0.5),
    ];
    const worldCorners = cornersNdc.map((corner) => corner.unproject(this.camera));
    const vertices = new Float32Array([
      worldCorners[0].x, worldCorners[0].y, worldCorners[0].z,
      worldCorners[1].x, worldCorners[1].y, worldCorners[1].z,
      worldCorners[2].x, worldCorners[2].y, worldCorners[2].z,
      worldCorners[3].x, worldCorners[3].y, worldCorners[3].z,
    ]);
    const indices = new Uint32Array([0, 2, 1, 0, 3, 2]);
    geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    const material = new THREE.MeshBasicMaterial({ color: "red", wireframe: false });
    material.colorWrite = colorWrite;
    material.depthWrite = false;
    material.depthTest = false;
    material.stencilWrite = true;
    material.stencilRef = ref;
    material.stencilFunc = THREE.AlwaysStencilFunc;
    material.stencilZPass = THREE.ReplaceStencilOp;

    // Draw the mask before plot materials test the stencil.
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = -1;
    this.stencilRects.push(mesh.uuid);
    this.scene.add(mesh);
  }

  getOverlappingBoxesInClipSpace(currentRect) {
    const currentBoxId = this.boxId;
    const idParts = (currentBoxId || "").split("-");
    const allBoxNodes = d3.select(this.ownerDocument.getElementById(this.boardId)).selectAll(".board-box").nodes();
    const allBoxIds = allBoxNodes.map((box) => box.id);

    // Each level adds "-box-<number>" to the parent ID. Collect the current
    // box and its ancestors so the containing boxes never mask their own plot.
    const pathIds = new Set();
    for (let length = idParts.length; length > 1; length -= 2) {
      pathIds.add(idParts.slice(0, length).join("-"));
    }

    const siblingIds = new Set();
    for (let length = idParts.length; length > 1; length -= 2) {
      const parentPrefix = idParts.slice(0, length - 2).join("-");
      const siblings = allBoxIds.filter(
        (id) =>
          id.startsWith(parentPrefix) &&
          id.split("-").length === length &&
          !pathIds.has(id)
      );
      siblings.forEach((id) => siblingIds.add(id));
    }

    // Preserve DOM order. Only boxes drawn after this plot can cover it.
    const candidateIds = Array.from(siblingIds);
    candidateIds.push(currentBoxId);
    const candidates = allBoxNodes.filter((node) => candidateIds.includes(node.id));
    const currentIndex = candidates.findIndex((node) => node.id === currentBoxId);
    const foregroundBoxes = candidates.filter((_, index) => currentIndex < index);
    const foregroundRects = foregroundBoxes.map((node) => node.getBoundingClientRect());

    // Map CSS pixels to normalised device coordinates in the full plot.
    // DOM y increases downwards, so measure y from the plot's bottom edge.
    const clipRects = foregroundRects.map((rect) => {
      const left = (rect.left - currentRect.left) / currentRect.width * 2 - 1;
      const right = (rect.right - currentRect.left) / currentRect.width * 2 - 1;
      const top =
        (currentRect.top + currentRect.height - rect.top) / currentRect.height * 2 - 1;
      const bottom =
        (currentRect.top + currentRect.height - rect.bottom) / currentRect.height * 2 - 1;
      const overlap = left < 1 && right > -1 && bottom < 1 && top > -1;
      return { left, right, top, bottom, overlap };
    });
    return clipRects.filter((rect) => rect.overlap === true);
  }
}
