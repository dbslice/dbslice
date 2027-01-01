// Draw profiles and dimension cuts in data coordinates on a supplied scene.
//
// Renderer fits an orthographic view and keeps any SVG axes in step with it.
// Component binds the board's current selection, shared dimensions and controls.

import * as THREE from "three";
import * as d3 from "d3v7";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { captureMouseDrag } from "./rendering/captureMouseDrag.js";
import { axisMargins, drawAxes } from "./rendering/svgAxes.js";
import { bindLineCuts } from "./bindLineCuts.js";
import { disposeMesh } from "./disposeMesh.js";
import {
  canBindLineFilter, initLineSelection, lineColourDomain, prepareLineInputs, selectedLineSeries,
} from "./LineSeries.js";
import { emptyState, lineData, lineLayout } from "./plotSchema.js";
import { WebGLPlotBase } from "./WebGLPlotBase.js";

export const type = "LineSeriesGL";
export const title = "Line plot · WebGL";
export { sourceType } from "./LineSeries.js";
export const surface = "webgl";

export const schema = {
  data: lineData,
  layout: {
    type: "object",
    additionalProperties: false,
    properties: {
      ...lineLayout,
      cameraSync: { type: "boolean" },
    },
  },
  state: emptyState,
};

export function prepareInputs(inputs, resources) {
  return prepareLineInputs(type, inputs, resources);
}

function lineMargins(layout) {
  if (layout.xLabel || layout.yLabel || layout.xAxisLabel || layout.yAxisLabel) {
    return axisMargins(layout.margin);
  }
  return { top: 5, right: 20, bottom: 30, left: 53, ...layout.margin };
}

function lineRange(configured, min, max) {
  if (configured) {
    [min, max] = configured;
    if (min !== max) {
      return [min, max];
    }
  }

  // Pad the data range by 5% on each side. For a constant series, use its
  // magnitude (or one data unit at zero) to keep the camera span non-zero.
  const span = max - min || Math.abs(min) || 1;
  return [min - 0.05 * span, max + 0.05 * span];
}

function createLine(positions, width, height, colour, lineWidth) {
  const geometry = new LineGeometry();
  geometry.setPositions(positions);
  const material = new LineMaterial({
    color: colour,
    linewidth: lineWidth,
    resolution: new THREE.Vector2(width, height),
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
  });
  return new Line2(geometry, material);
}

export class Renderer {
  constructor({ scene, camera, controls, element, onViewChange }) {
    this.scene = scene;
    this.camera = camera;
    this.controls = controls;
    this.onViewChange = onViewChange;
    this.overlay = element ? d3.select(element).append("g").attr("class", "line-series-gl") : null;
    this.xScale = d3.scaleLinear();
    this.yScale = d3.scaleLinear();
    this.lines = [];
    this.cuts = [];
    this.cutLineMeshes = new Map();
    this.highlighted = new Set();
    this.axisZoom = new Map();
  }

  /** Width and height are the inner plot dimensions in CSS pixels. */
  update({ series = [], width, height, layout = {}, colourDomain, cuts = layout.cuts }) {
    if (!this.scene) {
      return;
    }
    this.clearLines();
    if (width <= 0 || height <= 0 || !series.some(profile => profile.data?.length)) {
      this.xRange = null;
      this.yRange = null;
      this.setCuts([]);
      this.releaseAxisZoom();
      this.overlay?.selectAll("*").remove();
      return;
    }

    this.layout = layout;
    this.width = width;
    this.height = height;
    this.xScale.range([0, width]);
    this.yScale.range([height, 0]);
    this.setRanges(series);

    // The domain may include profiles outside the current selection.
    const domain = colourDomain ?? (Array.isArray(layout.cSet) ? layout.cSet : []);
    const colour = d3.scaleOrdinal(domain, layout.colourMap ?? d3.schemeTableau10);
    for (const profile of series) {
      if (!profile.data || profile.data.length < 2) {
        continue;
      }
      const positions = [];
      for (const point of profile.data) {
        positions.push(point.x, point.y, 0);
      }
      const baseColour = profile.cKey === undefined ? layout.colour ?? 0x6495ed : colour(profile.cKey);
      const line = createLine(positions, width, height, baseColour, layout.lineWidth ?? 2.5);
      line.computeLineDistances();
      line.renderOrder = 10;
      line.userData = { seriesData: profile, colour: baseColour };
      this.scene.add(line);
      this.lines.push(line);
    }
    this.applyHighlights();
    this.cuts = cuts ?? [];
    this.updateView();
  }

  clearLines() {
    for (const line of this.lines) {
      disposeMesh(this.scene, line);
    }
    this.lines = [];
  }

  highlightItems(ids) {
    this.highlighted = new Set(ids);
    this.applyHighlights();
  }

  applyHighlights() {
    for (const line of this.lines) {
      const { seriesData, colour } = line.userData;
      const active = this.highlighted.has(seriesData.itemId);
      line.material.color.set(this.highlighted.size && !active ? 0xd3d3d3 : colour);
      line.material.linewidth = (this.layout.lineWidth ?? 2.5) * (active ? 1.5 : 1);
    }
  }

  setRanges(series) {
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const profile of series) {
      for (const point of profile.data ?? []) {
        xMin = Math.min(xMin, point.x);
        xMax = Math.max(xMax, point.x);
        yMin = Math.min(yMin, point.y);
        yMax = Math.max(yMax, point.y);
      }
    }

    const xRange = lineRange(this.layout.xRange, xMin, xMax);
    const yRange = lineRange(this.layout.yRange, yMin, yMax);

    // Preserve the current pan and zoom while the underlying ranges stay the same.
    const sameX = this.xRange && xRange.every((value, i) => value === this.xRange[i]);
    const sameY = this.yRange && yRange.every((value, i) => value === this.yRange[i]);
    if (sameX && sameY) {
      return;
    }

    this.releaseAxisZoom();
    this.xRange = xRange;
    this.yRange = yRange;
    if (!this.camera) {
      return;
    }
    const camera = this.camera;
    camera.zoom = 1;
    this.setCameraAxis("x", xRange);
    this.setCameraAxis("y", yRange);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  setCameraAxis(axis, [start, end]) {
    const camera = this.camera;
    const centre = (start + end) / 2;
    camera.position[axis] = centre;
    if (this.controls) {
      this.controls.target[axis] = centre;
    }

    // updateView() divides the frustum by zoom. Undo that division here so an
    // axis gesture sets the requested visible span without changing the other axis.
    const halfSpan = (end - start) * camera.zoom / 2;
    if (axis === "x") {
      camera.left = -halfSpan;
      camera.right = halfSpan;
    } else {
      camera.bottom = -halfSpan;
      camera.top = halfSpan;
    }
  }

  /** Keep axes and guides aligned after the host pans or zooms the camera. */
  updateView() {
    if (!this.xRange) {
      return;
    }
    // Rotation is disabled and the frustum is symmetric about the controls target.
    if (this.camera) {
      const { right, top, zoom, position } = this.camera;
      const { x, y } = position;
      this.xScale.domain([x - right / zoom, x + right / zoom]);
      this.yScale.domain([y - top / zoom, y + top / zoom]);
    } else {
      this.xScale.domain(this.xRange);
      this.yScale.domain(this.yRange);
    }

    if (this.overlay) {
      this.drawAxes();
    }
    this.setCuts(this.cuts);
  }

  drawAxes() {
    const { xAxisLabel, yAxisLabel } = this.layout;
    const margin = lineMargins(this.layout);
    this.overlay.attr("transform", "translate(" + margin.left + ",0)");
    const { xAxis, yAxis } = drawAxes(this.overlay, {
      x: this.xScale,
      y: this.yScale,
      xLabel: xAxisLabel,
      yLabel: yAxisLabel,
      layout: { grid: false, ...this.layout, margin },
    });

    if (this.camera && this.layout.panZoom !== false) {
      this.bindAxisZoom(xAxis, "x", this.xScale);
      this.bindAxisZoom(yAxis, "y", this.yScale);
    } else {
      this.releaseAxisZoom();
    }
  }

  bindAxisZoom(group, axis, scale) {
    if (this.axisZoom.has(axis)) {
      return;
    }
    // OrbitControls can move the view between axis gestures. Apply each change
    // to the visible scale so the value under the pointer stays in place.
    let previous;
    const zoom = d3.zoom()
      .extent(() => [[0, 0], [this.width, this.height]])
      .on("start", ({ transform, sourceEvent }) => {
        previous = transform;
        if (sourceEvent?.type === "mousedown") {
          this.cancelDrag = captureMouseDrag(sourceEvent, "zoom");
        }
      })
      .on("end", ({ sourceEvent }) => {
        if (sourceEvent?.type === "mouseup") {
          this.cancelDrag = null;
        }
      })
      .on("zoom", ({ transform }) => {
        // D3 supplies cumulative transforms. Recover the scale factor and
        // translation in CSS pixels since the previous event.
        const k = transform.k / previous.k;
        const dx = transform.x - k * previous.x;
        const dy = transform.y - k * previous.y;
        previous = transform;

        const change = d3.zoomIdentity.translate(dx, dy).scale(k);
        const visible = axis === "x" ? change.rescaleX(scale) : change.rescaleY(scale);
        this.setCameraAxis(axis, visible.domain());
        this.camera.updateProjectionMatrix();
        this.camera.updateMatrixWorld();
        this.updateView();
        this.onViewChange?.();
      });
    this.axisZoom.set(axis, zoom);
    group.style("cursor", "grab")
      .style("user-select", "none")
      .style("pointer-events", "bounding-box")
      .call(zoom);
  }

  releaseAxisZoom() {
    this.cancelDrag?.();
    this.cancelDrag = null;
    for (const zoom of this.axisZoom.values()) {
      zoom.on("start zoom end", null);
    }
    this.axisZoom.clear();
    this.overlay?.selectAll(".axis-x, .axis-y")
      .interrupt()
      .on(".zoom", null)
      .style("cursor", null)
      .style("pointer-events", null);
  }

  setCuts(cuts = []) {
    if (!this.scene || (!this.xRange && cuts.length)) {
      return;
    }
    this.cuts = cuts;
    const names = new Set(cuts.map(cut => cut.dimensionName));
    for (const [name, line] of this.cutLineMeshes) {
      if (!names.has(name)) {
        disposeMesh(this.scene, line);
        this.cutLineMeshes.delete(name);
      }
    }
    for (const cut of cuts) {
      let line = this.cutLineMeshes.get(cut.dimensionName);
      if (!line) {
        // Pan and zoom update both endpoints in this same buffer.
        line = createLine([0, 0, 0, 0, 0, 0], this.width, this.height, 0xd0d5db, 3);
        line.material.depthTest = false;
        line.renderOrder = 15;
        this.cutLineMeshes.set(cut.dimensionName, line);
        this.scene.add(line);
      }
      const { instanceStart, instanceEnd } = line.geometry.attributes;
      if (cut.type === "x") {
        const x = cut.value ?? d3.mean(this.xRange);
        const [bottom, top] = this.yScale.domain();
        instanceStart.setXYZ(0, x, bottom, 0);
        instanceEnd.setXYZ(0, x, top, 0);
      } else {
        const y = cut.value ?? d3.mean(this.yRange);
        const [left, right] = this.xScale.domain();
        instanceStart.setXYZ(0, left, y, 0);
        instanceEnd.setXYZ(0, right, y, 0);
      }
      // Three.js interleaves both endpoints in a single attribute buffer.
      instanceStart.data.needsUpdate = true;
      line.geometry.computeBoundingBox();
      line.geometry.computeBoundingSphere();
      line.material.resolution.set(this.width, this.height);
      line.material.color.set(cut.brushing ? 0x42d4f5 : 0xd0d5db);
    }
  }

  destroy() {
    this.update({ series: [] });
    this.highlighted.clear();
    this.overlay?.remove();
    this.overlay = null;
    this.scene = null;
    this.camera = null;
    this.controls = null;
    this.onViewChange = null;
  }
}

export class Component extends WebGLPlotBase {
  static componentType = type;

  constructor(options = {}) {
    const { layout = {} } = options;
    super({
      ...options,
      layout: {
        ...layout,
        margin: lineMargins(layout),
        highlightItems: layout.highlightItems ?? true,
        lineWidth: layout.lineWidth ?? 2.5,
      },
    });
    this.lineRenderer = null;
    this.cuts = [];
  }

  canBindFilter(filter) {
    return canBindLineFilter(this, filter);
  }

  toSpec() {
    if (this.itemSelection) {
      return this.itemSelection.updateSpec(super.toSpec());
    }
    return this.filteredSpec();
  }

  initBindings() {
    super.initBindings();
    // The y title extends into the margin above the SVG overlay.
    this.overlay.style("overflow", "visible");
    initLineSelection(this);
  }

  getCameraSpec() {
    return super.getCameraSpec("ortho");
  }

  resizeCamera() {
    // The frustum stays in data units. Renderer.update() resizes the pixel mapping.
  }

  configureControls(controls) {
    controls.enableRotate = false;
    controls.zoomSpeed = 3;
  }

  onControlsChange() {
    this.lineRenderer?.updateView();
  }

  updateContent() {
    if (!this.lineRenderer) {
      this.lineRenderer = new Renderer({
        scene: this.scene,
        camera: this.camera,
        controls: this.controls,
        element: this.overlay.node(),
        onViewChange: () => this.requestRender(),
      });
    }
    const renderer = this.lineRenderer;
    const layout = this.layout;
    this.controls.enabled = layout.panZoom !== false;
    renderer.update({
      series: selectedLineSeries(this),
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      layout: { ...layout, margin: this.marginTotal },
      colourDomain: lineColourDomain(this),
      cuts: this.boundCuts === layout.cuts ? this.cuts : [],
    });

    // Cut defaults use the first visible range. Keep the same dimensions when
    // the selection is empty and restore their current values when it returns.
    if (renderer.xRange && this.boundCuts !== layout.cuts) {
      this.releaseBindings("dimensions:cuts");
      this.cuts = [];
      bindLineCuts(this, renderer.xRange, renderer.yRange);
      this.boundCuts = layout.cuts;
      renderer.setCuts(this.cuts);
    }
  }

  setCutLinePosition(dimensionName) {
    if (this.lineRenderer?.cutLineMeshes.has(dimensionName)) {
      this.lineRenderer.setCuts(this.cuts);
      this.requestRender();
    }
  }

  highlightItems(ids = this.highlightedItemIds) {
    this.lineRenderer?.highlightItems(ids);
    this.requestRender();
  }

  remove() {
    this.lineRenderer?.destroy();
    this.lineRenderer = null;
    this.cuts = [];
    super.remove();
  }
}
