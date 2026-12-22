// Draw a set of line series on the shared WebGL canvas.
//
// LineSeriesGL responds to item, dimension and derived-data changes.

import { bindLineCuts } from "./bindLineCuts.js";
import { initLineSelection } from "./ItemSelection.js";
import * as THREE from "three";
import * as d3 from "d3v7";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { WebGLPlotBase } from "./WebGLPlotBase.js";

class LineSeriesGL extends WebGLPlotBase {
  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 20, bottom: 30, left: 53 };
    options.layout.highlightItems ??= true;
    options.layout.lineWidth ??= 2.5;
    super(options);
    this.componentType = options.componentType || "LineSeriesGL";
    this.lineUuids = [];
    this.cuts = [];
    this.cutLineMeshes = new Map();
  }

  initBindings() {
    super.initBindings();
    initLineSelection(this);
  }

  getCameraSpec() {
    return super.getCameraSpec("ortho");
  }

  configureControls(controls) {
    controls.enableRotate = false;
  }

  onControlsChange() {
    if (this.lineUuids.length) {
      this.updateCutLines();
      this.addAxes();
    }
  }

  updateContent() {
    const hasPoints = this.data?.series?.some((series) => series.data?.length);
    if (!hasPoints || this.plotAreaWidth <= 0 || this.plotAreaHeight <= 0) {
      this.clearLines();
      this.cutLineMeshes.forEach((_, name) => this.removeCutLineMesh(name));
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

    this.addAxes();
    this.cuts.forEach((cut) => {
      if (!cut.line) {
        this.addCutLine(cut);
      }
      this.setCutLinePosition(cut.dimensionName);
    });
  }

  setRanges() {
    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    this.data.series.forEach((series) => {
      series.data.forEach((pt) => {
        xMin = Math.min(xMin, pt.x);
        xMax = Math.max(xMax, pt.x);
        yMin = Math.min(yMin, pt.y);
        yMax = Math.max(yMax, pt.y);
      });
    });
    const xDiff = xMax - xMin;
    const yDiff = yMax - yMin;
    this.xRange = this.layout.xRange || [xMin - 0.05 * xDiff, xMax + 0.05 * xDiff];
    this.yRange = this.layout.yRange || [yMin - 0.05 * yDiff, yMax + 0.05 * yDiff];
    this.xMid = (this.xRange[0] + this.xRange[1]) / 2;
    this.yMid = (this.yRange[0] + this.yRange[1]) / 2;
  }

  buildLines() {
    const colour = this.layout.colourMap === undefined ? d3.scaleOrdinal(d3.schemeTableau10) : d3.scaleOrdinal(this.layout.colourMap);
    if (this.layout.cSet !== undefined && this.highlightFilter) {
      colour.domain(Array.isArray(this.layout.cSet) ? this.layout.cSet : this.highlightFilter.categoricalUniqueValues[this.layout.cSet]);
    }
    const width = this.plotAreaWidth;
    const height = this.plotAreaHeight;

    this.data.series.forEach((series) => {
      if (!series.data || series.data.length < 2) return;
      const positions = [];
      series.data.forEach((pt) => {
        positions.push(pt.x, pt.y, 0);
      });
      const geom = new LineGeometry();
      geom.setPositions(positions);
      const mat = new LineMaterial({
        color: (series.cKey !== undefined) ? colour(series.cKey) : 0x6495ed,
        linewidth: this.layout.lineWidth || 2.5,
        resolution: new THREE.Vector2(width, height)
      });
      mat.stencilWrite = true;
      mat.stencilRef = 1;
      mat.stencilFunc = THREE.NotEqualStencilFunc;

      const line = new Line2(geom, mat);
      line.computeLineDistances();
      line.renderOrder = 10;
      line.userData = { seriesData: series };
      this.scene.add(line);
      this.lineUuids.push(line.uuid);
    });
  }

  clearLines() {
    this.lineUuids.forEach((uuid) => {
      const obj = this.scene.getObjectByProperty("uuid", uuid);
      if (!obj) return;
      obj.geometry?.dispose?.();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m?.dispose?.());
      else obj.material?.dispose?.();
      this.scene.remove(obj);
    });
    this.lineUuids = [];
  }

  addAxes() {
    const overlay = d3.select(`#${this.id}`).select(".svg-overlay");
    const layout = this.layout;
    const xScale = d3.scaleLinear().domain(this.xRange).range([0, this.plotAreaWidth]);
    const yScale = d3.scaleLinear().domain(this.yRange).range([this.plotAreaHeight, 0]);
    const standOff = 2;

    const xAxis = d3.axisBottom(xScale);
    if (layout.xTickNumber !== undefined) xAxis.ticks(layout.xTickNumber);
    if (layout.xTickFormat !== undefined) xAxis.tickFormat(d3.format(layout.xTickFormat));
    const yAxis = d3.axisLeft(yScale);
    if (layout.yTickNumber !== undefined) yAxis.ticks(layout.yTickNumber);
    if (layout.yTickFormat !== undefined) yAxis.tickFormat(d3.format(layout.yTickFormat));

    let gX = overlay.select(".axis-x");
    if (gX.empty()) {
      gX = overlay.append("g")
        .attr("transform", `translate(${this.marginTotal.left},${this.plotAreaHeight + standOff})`)
        .attr("class", "axis-x")
        .style("pointer-events", "bounding-box")
        .call(xAxis);
      gX.append("text")
        .attr("class", "x-axis-text")
        .attr("fill", "#000")
        .attr("x", this.plotAreaWidth)
        .attr("y", this.marginTotal.bottom - 5)
        .attr("text-anchor", "end")
        .style("pointer-events", "none")
        .style("user-select", "none")
        .text(layout.xAxisLabel);
    } else {
      gX.attr("transform", `translate(${this.marginTotal.left},${this.plotAreaHeight + standOff})`)
        .call(xAxis);
      gX.select(".x-axis-text").attr("x", this.plotAreaWidth);
    }

    let gY = overlay.select(".axis-y");
    if (gY.empty()) {
      gY = overlay.append("g")
        .attr("transform", `translate(${this.marginTotal.left - standOff},0)`)
        .attr("class", "axis-y")
        .style("pointer-events", "bounding-box")
        .call(yAxis);
      gY.append("text")
        .attr("fill", "#000")
        .attr("transform", "rotate(-90)")
        .attr("x", 0)
        .attr("y", -this.marginTotal.left + 15)
        .attr("text-anchor", "end")
        .style("pointer-events", "none")
        .style("user-select", "none")
        .text(layout.yAxisLabel);
    } else {
      gY.attr("transform", `translate(${this.marginTotal.left - standOff},0)`)
        .call(yAxis);
    }
  }

  highlightItems(highlightItemIds = this.highlightedItemIds) {
    if (!this.highlightFilter || !this.scene) {
      return;
    }
    const colour = this.layout.colourMap === undefined ? d3.scaleOrdinal(d3.schemeTableau10) : d3.scaleOrdinal(this.layout.colourMap);
    if (this.layout.cSet !== undefined) {
      colour.domain(Array.isArray(this.layout.cSet) ? this.layout.cSet : this.highlightFilter.categoricalUniqueValues[this.layout.cSet]);
    }
    this.scene.children.forEach((obj) => {
      if (!obj.userData.seriesData) return;
      if (!highlightItemIds || highlightItemIds.length === 0) {
        obj.material.color.set((obj.userData.seriesData.cKey !== undefined) ? colour(obj.userData.seriesData.cKey) : 0x6495ed);
        obj.material.linewidth = this.layout.lineWidth || 2.5;
      } else {
        obj.material.color.set(0xd3d3d3);
        obj.material.linewidth = this.layout.lineWidth || 2.5;
        highlightItemIds.forEach((itemId) => {
          if (obj.userData.seriesData.itemId == itemId) {
            obj.material.color.set((obj.userData.seriesData.cKey !== undefined) ? colour(obj.userData.seriesData.cKey) : 0x6495ed);
            obj.material.linewidth = (this.layout.lineWidth || 2.5) * 1.5;
          }
        });
      }
      obj.material.needsUpdate = true;
    });
    this.requestRender();
  }

  addCutLine(cut) {
    const width = this.plotAreaWidth;
    const height = this.plotAreaHeight;
    let positions;
    if (cut.type == "x") {
      positions = [cut.value, this.yRange[0], 0, cut.value, this.yRange[1], 0];
    } else {
      positions = [this.xRange[0], cut.value, 0, this.xRange[1], cut.value, 0];
    }
    const geom = new LineGeometry();
    geom.setPositions(positions);
    const mat = new LineMaterial({
      color: cut.brushing ? 0x42d4f5 : 0xd0d5db,
      linewidth: 3,
      resolution: new THREE.Vector2(width, height)
    });
    mat.stencilWrite = true;
    mat.stencilRef = 1;
    mat.stencilFunc = THREE.NotEqualStencilFunc;
    mat.depthTest = false;
    const line = new Line2(geom, mat);
    line.computeLineDistances();
    line.renderOrder = 15;
    cut.line = line;
    this.cutLineMeshes.set(cut.dimensionName, line);
    this.scene.add(line);
  }

  setCutLinePosition(dimensionName) {
    const cut = this.cuts.find((d) => d.dimensionName == dimensionName);
    if (!cut || !cut.line) return;
    let positions;
    if (cut.type == "x") {
      positions = [cut.value, this.yRange[0], 0, cut.value, this.yRange[1], 0];
    } else {
      positions = [this.xRange[0], cut.value, 0, this.xRange[1], cut.value, 0];
    }
    cut.line.geometry.setPositions(positions);
    cut.line.computeLineDistances();
    cut.line.material.color.set(cut.brushing ? 0x42d4f5 : 0xd0d5db);
    cut.line.material.needsUpdate = true;
  }

  updateCutLines() {
    this.cuts.forEach((cut) => this.setCutLinePosition(cut.dimensionName));
  }

  removeCutLineMesh(name) {
    const existing = this.cutLineMeshes.get(name);
    if (!existing) return;
    existing.geometry?.dispose?.();
    if (Array.isArray(existing.material)) existing.material.forEach((m) => m?.dispose?.());
    else existing.material?.dispose?.();
    this.scene.remove(existing);
    this.cutLineMeshes.delete(name);
    const cut = this.cuts.find((entry) => entry.dimensionName === name);
    if (cut) {
      cut.line = null;
    }
  }

  remove() {
    this.clearLines();
    this.cutLineMeshes.forEach((_, name) => this.removeCutLineMesh(name));
    super.remove();
  }
}

export { LineSeriesGL };
