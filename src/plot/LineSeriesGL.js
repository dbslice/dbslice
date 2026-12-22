// Draw a set of line series on the shared WebGL canvas.
//
// LineSeriesGL keeps vertices in data coordinates. The orthographic camera
// determines which values the SVG axes and shared cuts display.

import { bindLineCuts } from "./bindLineCuts.js";
import { disposeMesh } from "./disposeMesh.js";
import { initLineSelection } from "./ItemSelection.js";
import * as THREE from "three";
import * as d3 from "d3v7";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { WebGLPlotBase } from "./WebGLPlotBase.js";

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

// Each draw or highlight starts a fresh scale. Without a fixed domain, D3 assigns
// colours in the order the series keys are looked up.
function makeSeriesColour({ colourMap = d3.schemeTableau10, cSet }, filter) {
  const colour = d3.scaleOrdinal(colourMap);
  if (cSet !== undefined && filter) {
    const domain = Array.isArray(cSet) ? cSet : filter.categoricalUniqueValues[cSet];
    colour.domain(domain);
  }

  return (series) => series.cKey !== undefined ? colour(series.cKey) : 0x6495ed;
}

class LineSeriesGL extends WebGLPlotBase {
  static componentType = "LineSeriesGL";

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 20, bottom: 30, left: 53 };
    options.layout.highlightItems ??= true;
    options.layout.lineWidth ??= 2.5;
    super(options);
    this.lineUuids = [];
    this.cuts = [];
    this.cutLineMeshes = new Map();
    this.xScale = d3.scaleLinear();
    this.yScale = d3.scaleLinear();
  }

  initBindings() {
    super.initBindings();
    // The label at the top of the y axis extends into the plot's top margin.
    this.overlay.style("overflow", "visible");
    initLineSelection(this);
  }

  getCameraSpec() {
    return super.getCameraSpec("ortho");
  }

  resizeCamera() {
    // The frustum is in data units. Resizing changes only the mapping to CSS pixels.
    this.xScale.range([0, this.plotAreaWidth]);
    this.yScale.range([this.plotAreaHeight, 0]);
  }

  configureControls(controls) {
    controls.enableRotate = false;
    controls.enableDamping = false;
    controls.zoomSpeed = 3;
  }

  onControlsChange() {
    if (this.xRange) {
      this.updateView();
    }
  }

  updateView() {
    // Rotation is disabled and the frustum is symmetric about the controls target.
    const camera = this.camera;
    const halfWidth = camera.right / camera.zoom;
    const halfHeight = camera.top / camera.zoom;
    const { x, y } = camera.position;
    this.xScale.domain([x - halfWidth, x + halfWidth]);
    this.yScale.domain([y - halfHeight, y + halfHeight]);
    this.addAxes();
    for (const cut of this.cuts) {
      if (!cut.line) {
        this.addCutLine(cut);
      }
      this.positionCutLine(cut);
    }
  }

  updateContent() {
    const hasPoints = this.data?.series?.some((series) => series.data?.length);
    if (!hasPoints || this.plotAreaWidth <= 0 || this.plotAreaHeight <= 0) {
      this.clearLines();
      this.cutLineMeshes.forEach((_, name) => this.removeCutLineMesh(name));
      this.xRange = null;
      this.yRange = null;
      this.releaseAxisZoom();
      this.overlay?.selectAll("*").remove();
      return;
    }

    this.setRanges();
    // Cuts default to the middle of the first usable range. Their dimension
    // subscriptions survive subsequent resizes and empty selections.
    if (!this.cuts.length) {
      bindLineCuts(this, this.xRange, this.yRange);
    }

    this.clearLines();
    this.buildLines();
    this.updateView();
  }

  setRanges() {
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const series of this.data.series) {
      for (const point of series.data ?? []) {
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

    this.xRange = xRange;
    this.yRange = yRange;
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
    this.controls.target[axis] = centre;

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

  buildLines() {
    const seriesColour = makeSeriesColour(this.layout, this.highlightFilter);

    // Vertices use data units. LineMaterial measures resolution and width in CSS pixels.
    const widthCss = this.plotAreaWidth;
    const heightCss = this.plotAreaHeight;

    this.data.series.forEach((series) => {
      if (!series.data || series.data.length < 2) {
        return;
      }

      const positions = [];
      series.data.forEach((point) => {
        positions.push(point.x, point.y, 0);
      });
      const geometry = new LineGeometry();
      geometry.setPositions(positions);

      const material = new LineMaterial({
        color: seriesColour(series),
        linewidth: this.layout.lineWidth || 2.5,
        resolution: new THREE.Vector2(widthCss, heightCss),
      });
      material.stencilWrite = true;
      material.stencilRef = 1;
      material.stencilFunc = THREE.NotEqualStencilFunc;

      const line = new Line2(geometry, material);
      line.computeLineDistances();
      line.renderOrder = 10;
      line.userData = { seriesData: series };
      this.scene.add(line);
      this.lineUuids.push(line.uuid);
    });
  }

  clearLines() {
    this.lineUuids.forEach((uuid) => {
      const line = this.scene.getObjectByProperty("uuid", uuid);
      if (!line) {
        return;
      }

      disposeMesh(this.scene, line);
    });
    this.lineUuids = [];
  }

  addAxes() {
    const overlay = this.overlay;
    const layout = this.layout;
    const gapCss = 2;

    const xAxis = d3.axisBottom(this.xScale);
    if (layout.xTickNumber !== undefined) {
      xAxis.ticks(layout.xTickNumber);
    }
    if (layout.xTickFormat !== undefined) {
      xAxis.tickFormat(d3.format(layout.xTickFormat));
    }
    const yAxis = d3.axisLeft(this.yScale);
    if (layout.yTickNumber !== undefined) {
      yAxis.ticks(layout.yTickNumber);
    }
    if (layout.yTickFormat !== undefined) {
      yAxis.tickFormat(d3.format(layout.yTickFormat));
    }

    let xAxisGroup = overlay.select(".axis-x");
    if (xAxisGroup.empty()) {
      xAxisGroup = overlay.append("g")
        .attr("transform", `translate(${this.marginTotal.left},${this.plotAreaHeight + gapCss})`)
        .attr("class", "axis-x")
        .style("pointer-events", "bounding-box")
        .call(xAxis);
      this.bindAxisZoom(xAxisGroup, "x", this.xScale);
      xAxisGroup.append("text")
        .attr("class", "x-axis-text")
        .attr("fill", "#000")
        .attr("x", this.plotAreaWidth)
        .attr("y", this.marginTotal.bottom - 5)
        .attr("text-anchor", "end")
        .style("pointer-events", "none")
        .style("user-select", "none")
        .text(layout.xAxisLabel);
    } else {
      xAxisGroup
        .attr("transform", `translate(${this.marginTotal.left},${this.plotAreaHeight + gapCss})`)
        .call(xAxis);
      xAxisGroup.select(".x-axis-text").attr("x", this.plotAreaWidth);
    }

    let yAxisGroup = overlay.select(".axis-y");
    if (yAxisGroup.empty()) {
      yAxisGroup = overlay.append("g")
        .attr("transform", `translate(${this.marginTotal.left - gapCss},0)`)
        .attr("class", "axis-y")
        .style("pointer-events", "bounding-box")
        .call(yAxis);
      this.bindAxisZoom(yAxisGroup, "y", this.yScale);
      yAxisGroup.append("text")
        .attr("fill", "#000")
        .attr("transform", "rotate(-90)")
        .attr("x", 0)
        .attr("y", -this.marginTotal.left + 15)
        .attr("text-anchor", "end")
        .style("pointer-events", "none")
        .style("user-select", "none")
        .text(layout.yAxisLabel);
    } else {
      yAxisGroup
        .attr("transform", `translate(${this.marginTotal.left - gapCss},0)`)
        .call(yAxis);
    }
  }

  bindAxisZoom(group, axis, scale) {
    // OrbitControls can move the view between axis gestures. Apply each change
    // to the visible scale so the value under the pointer stays in place.
    let previous;
    const zoom = d3.zoom()
      .on("start", ({ transform }) => {
        previous = transform;
      })
      .on("zoom", ({ transform }) => {
        if (this.removed || !this.xRange) {
          return;
        }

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
        this.requestRender();
      });
    group.style("cursor", "grab").style("user-select", "none").call(zoom);
  }

  releaseAxisZoom() {
    this.overlay?.selectAll(".axis-x, .axis-y").on(".zoom", null);
  }

  highlightItems(highlightItemIds = this.highlightedItemIds) {
    if (!this.highlightFilter || !this.scene) {
      return;
    }

    const seriesColour = makeSeriesColour(this.layout, this.highlightFilter);

    this.scene.children.forEach((line) => {
      const series = line.userData.seriesData;
      if (!series) {
        return;
      }

      if (!highlightItemIds || highlightItemIds.length === 0) {
        line.material.color.set(seriesColour(series));
        line.material.linewidth = this.layout.lineWidth || 2.5;
      } else {
        line.material.color.set(0xd3d3d3);
        line.material.linewidth = this.layout.lineWidth || 2.5;
        highlightItemIds.forEach((itemId) => {
          if (series.itemId == itemId) {
            line.material.color.set(seriesColour(series));
            line.material.linewidth = (this.layout.lineWidth || 2.5) * 1.5;
          }
        });
      }
      line.material.needsUpdate = true;
    });
    this.requestRender();
  }

  addCutLine(cut) {
    // Allocate one segment. Pan and zoom update its endpoints in the same buffer.
    const geometry = new LineGeometry();
    geometry.setPositions([0, 0, 0, 0, 0, 0]);
    const material = new LineMaterial({
      linewidth: 3,
      resolution: new THREE.Vector2(this.plotAreaWidth, this.plotAreaHeight),
    });
    material.stencilWrite = true;
    material.stencilRef = 1;
    material.stencilFunc = THREE.NotEqualStencilFunc;
    material.depthTest = false;

    const line = new Line2(geometry, material);
    line.renderOrder = 15;
    cut.line = line;
    this.cutLineMeshes.set(cut.dimensionName, line);
    this.scene.add(line);
  }

  setCutLinePosition(dimensionName) {
    const cut = this.cuts.find((entry) => entry.dimensionName === dimensionName);
    if (cut?.line) {
      this.positionCutLine(cut);
      this.requestRender();
    }
  }

  positionCutLine(cut) {
    const { geometry, material } = cut.line;
    const { instanceStart, instanceEnd } = geometry.attributes;
    if (cut.type === "x") {
      const [bottom, top] = this.yScale.domain();
      instanceStart.setXYZ(0, cut.value, bottom, 0);
      instanceEnd.setXYZ(0, cut.value, top, 0);
    } else {
      const [left, right] = this.xScale.domain();
      instanceStart.setXYZ(0, left, cut.value, 0);
      instanceEnd.setXYZ(0, right, cut.value, 0);
    }
    // Three.js interleaves both endpoints in a single attribute buffer.
    instanceStart.data.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    material.color.set(cut.brushing ? 0x42d4f5 : 0xd0d5db);
  }

  removeCutLineMesh(name) {
    const existing = this.cutLineMeshes.get(name);
    if (!existing) {
      return;
    }

    disposeMesh(this.scene, existing);
    this.cutLineMeshes.delete(name);
    const cut = this.cuts.find((entry) => entry.dimensionName === name);
    if (cut) {
      cut.line = null;
    }
  }

  remove() {
    this.releaseAxisZoom();
    this.clearLines();
    this.cutLineMeshes.forEach((_, name) => this.removeCutLineMesh(name));
    super.remove();
  }
}

export { LineSeriesGL };
