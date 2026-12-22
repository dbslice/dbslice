// Manage the scene, overlay and shared-canvas render pass for a WebGL plot.
//
// WebGLPlotBase schedules redraws after content changes and draws only during renderScene.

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
    const container = d3.select(`#${this.id}`);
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
    this.overlay
      .style("top", `${this.plotAreaTop}px`)
      .style("left", `${this.plotAreaLeft - this.marginTotal.left}px`)
      .attr(
        "width",
        this.plotAreaWidth + this.marginTotal.left + this.marginTotal.right
      )
      .attr("height", this.plotAreaHeight + this.marginTotal.bottom);
  }

  initBindings() {
    super.initBindings();
    this.renderer = this.contextServices?.renderer ?? null;
    const renderEvent = this.boardEvents?.webgl?.render ?? null;

    if (renderEvent && this.renderObserverId === null) {
      const subId = renderEvent.subscribeWithData?.({
        observer: this.renderScene.bind(this),
        data: { boxId: this.boxId },
      });
      if (subId != null) {
        this.renderObserverId = subId;
        this.subscriptions.push({ observable: renderEvent, id: subId });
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
    const container = d3.select(`#${this.id}`);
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
    // A mesh can only choose its projection after reading its surface bounds.
    if (!spec) {
      return;
    }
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

    // The projection follows the full plot area in CSS pixels, even when clipped.
    const width = Math.max(1e-6, this.plotAreaWidth);
    const height = Math.max(1, this.plotAreaHeight);
    if (camera.isOrthographicCamera) {
      camera.left = -width / 2;
      camera.right = width / 2;
      camera.top = height / 2;
      camera.bottom = -height / 2;
    } else {
      camera.aspect = width / height;
    }
    camera.updateProjectionMatrix();
  }

  ensureControls() {
    if (this.controls || !this.camera) {
      return;
    }
    const dom = this.plotAreaSel.node();
    if (!dom) {
      return;
    }

    // Orbit gestures belong to this plot. Keep them from moving the enclosing board.
    d3.select(dom)
      .on("pointerdown.orbit wheel.orbit", (event) => {
        event.preventDefault();
        event.stopPropagation();
      }, { passive: false })
      .on("pointermove.orbit pointerup.orbit pointercancel.orbit contextmenu.orbit", (event) => {
        event.stopPropagation();
      });

    const controls = new OrbitControls(this.camera, dom);
    this.controls = controls;
    controls.enableDamping = true;
    controls.target.fromArray(this.getCameraSpec().lookAt);
    this.configureControls(controls);
    controls.update();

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
    const shared = this.plotGroupState?.sharedCamera;
    if (!shared?.position || shared === this._lastSharedCamera) {
      return;
    }

    // Copy the view once per snapshot. A controls.update() here could apply local
    // damping again and publish a second change while rendering the first one.
    this._lastSharedCamera = shared;
    this.camera.position.copy(shared.position);
    this.camera.rotation.copy(shared.rotation);
    this.camera.up.copy(shared.up);
    this.camera.zoom = shared.zoom;
    this.controls?.target.copy(shared.target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.onControlsChange();
  }

  requestRender() {
    if (!this.removed) {
      this.boardServices.scheduler?.markDirty();
    }
  }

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

    const plot = plotArea.node().getBoundingClientRect();
    const canvas = renderer.domElement.getBoundingClientRect();
    let left = Math.max(plot.left, canvas.left);
    let right = Math.min(plot.right, canvas.right);
    let top = Math.max(plot.top, canvas.top);
    let bottom = Math.min(plot.bottom, canvas.bottom);

    // The shared canvas sits outside the board and its scrollable groups.
    // Reproduce their overflow clipping in the scissor rectangle.
    for (const id of this.ancestorIds ?? []) {
      if (id === "context") {
        continue;
      }
      const clipId = id === this.boardId ? id : `${id}-component-plot-area`;
      const ancestor = document.getElementById(clipId);
      if (!ancestor) {
        continue;
      }
      const bounds = ancestor.getBoundingClientRect();
      left = Math.max(left, bounds.left);
      right = Math.min(right, bounds.right);
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
    if (right <= left || bottom <= top) {
      return;
    }

    // The viewport keeps the full projection as a plot scrolls out of view.
    // Three.js converts both rectangles from bottom-left CSS pixels to device pixels.
    this.refreshStencilRects(plot);
    renderer.setScissorTest(true);
    renderer.setViewport(plot.left - canvas.left, canvas.bottom - plot.bottom, plot.width, plot.height);
    renderer.setScissor(left - canvas.left, canvas.bottom - bottom, right - left, bottom - top);
    renderer.clear(true, true, true);
    renderer.render(this.scene, this.camera);
  }

  clearStencilRects() {
    this.stencilRects.forEach((uuid) => {
      const oldRect = this.scene.getObjectByProperty("uuid", uuid);
      if (!oldRect) return;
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
    overlaps.forEach((d) => {
      const margin = { left: 0.0, right: 0.02, top: 0.0, bottom: 0.02 };
      this.addStencilRect(
        {
          left: d.left - margin.left,
          right: d.right + margin.right,
          top: d.top + margin.top,
          bottom: d.bottom - margin.bottom,
        },
        1,
        !!this.layout?.showStencilRects
      );
    });
  }

  addStencilRect(rectClip, ref, colorWrite) {
    const geom = new THREE.BufferGeometry();
    const vertsClip = [
      new THREE.Vector3(rectClip.left, rectClip.top, 0.5),
      new THREE.Vector3(rectClip.right, rectClip.top, 0.5),
      new THREE.Vector3(rectClip.right, rectClip.bottom, 0.5),
      new THREE.Vector3(rectClip.left, rectClip.bottom, 0.5),
    ];
    const vertsWorld = vertsClip.map((v) => v.unproject(this.camera));
    const vertices = new Float32Array([
      vertsWorld[0].x,
      vertsWorld[0].y,
      vertsWorld[0].z,
      vertsWorld[1].x,
      vertsWorld[1].y,
      vertsWorld[1].z,
      vertsWorld[2].x,
      vertsWorld[2].y,
      vertsWorld[2].z,
      vertsWorld[3].x,
      vertsWorld[3].y,
      vertsWorld[3].z,
    ]);
    const indices = new Uint32Array([0, 2, 1, 0, 3, 2]);
    geom.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
    geom.setIndex(new THREE.BufferAttribute(indices, 1));

    const mat = new THREE.MeshBasicMaterial({ color: "red", wireframe: false });
    mat.colorWrite = colorWrite;
    mat.depthWrite = false;
    mat.depthTest = false;
    mat.stencilWrite = true;
    mat.stencilRef = ref;
    mat.stencilFunc = THREE.AlwaysStencilFunc;
    mat.stencilZPass = THREE.ReplaceStencilOp;

    const mesh = new THREE.Mesh(geom, mat);
    mesh.renderOrder = -1;
    this.stencilRects.push(mesh.uuid);
    this.scene.add(mesh);
  }

  getOverlappingBoxesInClipSpace(currentRect) {
    const currentBoxId = this.boxId;
    const parts = (currentBoxId || "").split("-");
    const allBoxNodes = d3.select(`#${this.boardId}`).selectAll(".board-box").nodes();
    const allBoxIds = allBoxNodes.map((box) => box.id);

    const ancestors = new Set();
    for (let i = parts.length; i > 1; i -= 2) {
      ancestors.add(parts.slice(0, i).join("-"));
    }

    const possibleOverlappingBoxesSet = new Set();
    for (let i = parts.length; i > 1; i -= 2) {
      const parentPrefix = parts.slice(0, i - 2).join("-");
      const siblings = allBoxIds.filter(
        (id) =>
          id.startsWith(parentPrefix) &&
          id.split("-").length === i &&
          !ancestors.has(id)
      );
      siblings.forEach((sibling) => possibleOverlappingBoxesSet.add(sibling));
    }
    const possibleOverlappingBoxes = Array.from(possibleOverlappingBoxesSet);
    possibleOverlappingBoxes.push(currentBoxId);

    const possibleOverlappingBoxNodes = allBoxNodes.filter((node) =>
      possibleOverlappingBoxes.includes(node.id)
    );
    const currentBoxNodeIndex = possibleOverlappingBoxNodes.findIndex(
      (node) => node.id === currentBoxId
    );
    const nearerBoxNodes = possibleOverlappingBoxNodes.filter(
      (_, index) => currentBoxNodeIndex < index
    );
    const nearerBoxRects = nearerBoxNodes.map((node) =>
      node.getBoundingClientRect()
    );
    const nearerBoxesClipSpace = nearerBoxRects.map((d) => {
      const left = (d.left - currentRect.left) / currentRect.width * 2 - 1;
      const right = (d.right - currentRect.left) / currentRect.width * 2 - 1;
      const top =
        (currentRect.top + currentRect.height - d.top) / currentRect.height * 2 - 1;
      const bottom =
        (currentRect.top + currentRect.height - d.bottom) / currentRect.height * 2 - 1;
      const overlap = left < 1 && right > -1 && bottom < 1 && top > -1;
      return { left, right, top, bottom, overlap };
    });
    return nearerBoxesClipSpace.filter((d) => d.overlap === true);
  }
}
