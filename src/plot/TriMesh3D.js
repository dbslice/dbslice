// Display a TM3 surface and its cuts on the shared WebGL canvas.
//
// TriMesh3D reads the mesh buffers, updates geometry and schedules derived cut data.

import * as THREE from "three";
import { WebGLPlotBase } from "./WebGLPlotBase.js";
import { interpolateSpectral } from "d3-scale-chromatic";
import * as d3 from "d3v7";
import { getLine, indexCutSurface } from "./cutQuadTrees.js";
import { bindMeshCutDrag, clearMeshCutGuide, previewMeshCut } from "./meshCutGuide.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

class TriMesh3D extends WebGLPlotBase {
  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 2, right: 0, bottom: 0, left: 0 };
    options.layout.twoDSameScale ??= true;
    options.layout.cuts ??= [];
    options.layout.cutWhileBrushing ??= false;
    options.layout.filterId ??= null;
    options.layout.highlightItems ??= false;
    super(options);
    if (this.layout.showXAxis) {
      this.marginAdd.bottom += 32;
      this.marginAdd.right += 12;
    }
    if (this.layout.showYAxis) {
      this.marginAdd.left += 35;
      this.marginAdd.top += 5;
    }
    if (this.layout.showColorBar) {
      this.marginAdd.right += 50;
    }
    this.componentType = options.componentType || "TriMesh3D";
    this.meshUuids = [];
    this.surfaceData = null;
    this.bounds = null;
    this.twoD = false;
    this.offsets = [];
    this.nSteps = 0;
    this.nSurfs = 0;
    this.vScale = [0, 1];
    this.colorScale = null;
    this.cuts = [];
    this.cutLineMeshes = new Map();
  }

  initBindings() {
    super.initBindings();

    // The first and last axis labels can extend beyond the overlay by half a tick label.
    this.overlay?.style("overflow", "visible");
    this.initCuts();
    const initialValues = new Map();
    for (const cut of this.cuts) {
      initialValues.set(cut.dimensionName, cut.value);
    }
    const values = this.bindDimensions({
      role: "cuts",
      names: initialValues.keys(),
      initialValues,
      onChange: this.onCutDimensionChange,
    });
    for (const cut of this.cuts) {
      cut.value = values.get(cut.dimensionName) ?? cut.value;
    }
    if (this.cuts.length) {
      this.releaseCutDrag = bindMeshCutDrag(this);
    }
  }

  getCameraSpec() {
    if (!this.bounds) {
      return null;
    }
    if (!this.twoD) {
      return super.getCameraSpec();
    }

    // Sections at constant X use world Y across the screen and Z upwards.
    const centre = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    const distance = 5 * (size.length() || 1);
    return {
      ...super.getCameraSpec("ortho"),
      position: [centre.x + distance, centre.y, centre.z],
      lookAt: centre.toArray(),
      up: [0, 0, 1],
      near: distance / 100,
      far: 2 * distance,
    };
  }

  configureControls(controls) {
    if (this.twoD) {
      controls.enableRotate = false;
      controls.enableDamping = false;
    }
  }

  resizeCamera() {
    if (!this.twoD || !this.camera || !this.bounds) {
      super.resizeCamera();
      return;
    }
    const size = this.bounds.getSize(new THREE.Vector3());
    let width = size.y || size.z || 1;
    let height = size.z || size.y || 1;
    if (this.layout.twoDSameScale) {
      const aspect = this.plotAreaWidth / Math.max(1, this.plotAreaHeight);
      if (aspect <= 0) {
        return;
      }
      height = Math.max(height, width / aspect);
      width = height * aspect;
    }
    this.camera.left = -width / 2;
    this.camera.right = width / 2;
    this.camera.top = height / 2;
    this.camera.bottom = -height / 2;
    this.camera.updateProjectionMatrix();
  }

  onControlsChange() {
    this.addAxes();
    for (const cut of this.cuts) {
      if (cut.guide) {
        previewMeshCut(this, cut);
      }
    }
  }

  updateContent() {
    if (!this.data?.byteLength) {
      this.clearSurface();
      return;
    }
    if (this.plotAreaWidth <= 0 || this.plotAreaHeight <= 0) {
      return;
    }
    const dataChanged = this.data !== this.surfaceData || this.newData;
    const [min, max] = this.layout.vScale ?? [0, 1];
    const scaleChanged = min !== this.vScale[0] || max !== this.vScale[1];
    if (!dataChanged && !scaleChanged && this.colourMap === this.layout.colourMap) {
      this.onControlsChange();
      this.addColorBar();
      return;
    }

    this.getOffsets();
    if (!this.nSteps || !this.nSurfs) {
      this.clearSurface();
      return;
    }

    this.prepareColorScale();
    this.clearMeshes();
    const surfaces = this.buildMeshesForStep(0);
    const bounds = new THREE.Box3();
    for (const surface of surfaces) {
      bounds.union(surface.bounds);
    }
    if (bounds.isEmpty()) {
      this.clearSurface();
      return;
    }

    const planar = bounds.min.x === bounds.max.x;
    const changeProjection = this.camera && Boolean(this.camera.isOrthographicCamera) !== planar;
    if (changeProjection || (planar && !this.bounds?.equals(bounds))) {
      this.releaseCamera();
    }
    this.bounds = bounds;
    this.twoD = planar;
    this.ensureCamera();
    this.ensureControls();
    this.surfaceData = this.data;
    this.newData = false;

    if (dataChanged) {
      for (const cut of this.cuts) {
        this.prepareCut(cut, surfaces);
      }
    }
    this.onControlsChange();
    this.addColorBar();
  }

  prepareColorScale() {
    if (this.textureLUT) {
      this.textureLUT.dispose();
      this.textureLUT = null;
    }
    const layout = this.layout;
    const vScale = layout.vScale ?? [0, 1];
    this.vScale = [...vScale];
    this.colourMap = layout.colourMap;
    const color = layout.colourMap
      ? d3.scaleSequential(layout.colourMap)
      : d3.scaleSequential((t) => interpolateSpectral(1 - t));
    color.domain([0, 1]);
    this.colorScale = color;
    const textureWidth = 512;
    const textureHeight = 1;
    const texData = new Uint8Array(4 * textureWidth * textureHeight);
    let k = 0;
    for (let i = 0; i < textureWidth; i++) {
      const t = i / (textureWidth - 1);
      const col = d3.rgb(color(t));
      texData[k++] = col.r;
      texData[k++] = col.g;
      texData[k++] = col.b;
      texData[k++] = 255;
    }
    this.textureLUT = new THREE.DataTexture(
      texData,
      textureWidth,
      textureHeight,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.textureLUT.colorSpace = THREE.SRGBColorSpace;
    this.textureLUT.generateMipmaps = false;
    this.textureLUT.minFilter = THREE.NearestFilter;
    this.textureLUT.magFilter = THREE.NearestFilter;
    this.textureLUT.wrapS = THREE.ClampToEdgeWrapping;
    this.textureLUT.wrapT = THREE.ClampToEdgeWrapping;
    this.textureLUT.anisotropy = 1;
    this.textureLUT.needsUpdate = true;
  }

  buildMeshesForStep(iStep) {
    const surfaces = [];
    for (let iSurf = 0; iSurf < (this.nSurfs || 0); iSurf++) {
      const surf = this.getSurface(iStep, iSurf);
      if (!surf) {
        continue;
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(surf.vertices, 3));
      geom.setAttribute("uv", new THREE.BufferAttribute(surf.uvs, 2));
      geom.setIndex(new THREE.BufferAttribute(surf.indices, 1));
      geom.computeBoundingBox();
      const bounds = geom.boundingBox;
      surfaces.push({ ...surf, bounds });
      const options = {
        side: THREE.DoubleSide,
        map: this.textureLUT,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: THREE.NotEqualStencilFunc,
      };
      let material;
      if (bounds.min.x === bounds.max.x) {
        // A head-on specular highlight can hide the entire field on a flat section.
        material = new THREE.MeshBasicMaterial({ ...options, toneMapped: false });
      } else {
        geom.computeVertexNormals();
        material = new THREE.MeshPhongMaterial({
          ...options,
          shininess: 60,
          specular: new THREE.Color(0xffffff),
        });
      }
      const mesh = new THREE.Mesh(geom, material);
      mesh.renderOrder = 1;
      this.meshUuids.push(mesh.uuid);
      this.scene.add(mesh);
    }
    return surfaces;
  }

  /** Index every TM3 snapshot before replacing the current mesh.
   * All offsets are bytes from the start of the file. Field samples stay in the buffer. */
  getOffsets() {
    const buffer = this.data;
    if (!buffer) {
      return;
    }
    let cursor = 0;

    function takeBytes(count, block) {
      const start = cursor;
      cursor += count;
      if (cursor > buffer.byteLength) {
        throw new RangeError(`TM3 has incomplete ${block} at byte ${start}`);
      }
      return start;
    }

    function readName() {
      const start = takeBytes(96, "name");
      const bytes = new Uint8Array(buffer, start, 96);
      return String.fromCharCode(...bytes).split("\u0000")[0].trim();
    }

    const header = takeBytes(8, "file header");
    const [nSteps, nSurfs] = new Int32Array(buffer, header, 2);
    if (nSteps < 0 || nSurfs < 0) {
      throw new RangeError("TM3 has a negative step or surface count");
    }

    const offsets = [];
    for (let iStep = 0; iStep < nSteps && nSurfs > 0; iStep++) {
      const surfaces = [];
      for (let iSurf = 0; iSurf < nSurfs; iSurf++) {
        const name = readName();
        const counts = takeBytes(12, "surface counts");
        const [nVerts, storedTriangles, nValues] = new Int32Array(buffer, counts, 3);
        if (nVerts < 0 || storedTriangles < 0 || nValues < 0) {
          throw new RangeError(`TM3 has a negative count on surface ${name} at step ${iStep}`);
        }
        if (nVerts > 0 && !nValues) {
          throw new RangeError(`TM3 has no field on surface ${name} at step ${iStep}`);
        }
        const bounds = new Float32Array(buffer, takeBytes(28, "surface bounds"), 7);

        // A zero triangle count on a later step reuses this surface's step-zero
        // geometry. Its field headers and samples still belong to the current step.
        let verticesOffset;
        let indicesOffset;
        let nTris = storedTriangles;
        if (nVerts > 0 && storedTriangles === 0) {
          const initial = offsets[0]?.[iSurf];
          if (!initial?.nTris) {
            throw new RangeError(`TM3 is missing geometry for surface ${name} at step 0`);
          }
          if (nVerts !== initial.nVerts) {
            throw new RangeError(`TM3 vertex count changed for fixed surface ${name} at step ${iStep}`);
          }
          verticesOffset = initial.verticesOffset;
          indicesOffset = initial.indicesOffset;
          nTris = initial.nTris;
        } else {
          verticesOffset = takeBytes(nVerts * 3 * 4, "vertices");
          indicesOffset = takeBytes(nTris * 3 * 4, "triangle indices");
        }

        const values = [];
        for (let iValue = 0; iValue < nValues; iValue++) {
          const field = readName();
          const range = new Float32Array(buffer, takeBytes(8, "field range"), 2);
          const offset = takeBytes(nVerts * 4, `values for ${field} at step ${iStep}`);
          values.push({ name: field, range, offset });
        }
        surfaces.push({
          name,
          nVerts,
          nTris,
          nValues,
          rMax: bounds[0],
          xRange: bounds.slice(1, 3),
          yRange: bounds.slice(3, 5),
          zRange: bounds.slice(5, 7),
          verticesOffset,
          indicesOffset,
          values,
        });
      }
      offsets.push(surfaces);
    }
    this.nSteps = nSteps;
    this.nSurfs = nSurfs;
    this.offsets = offsets;
  }

  getSurface(iStep, iSurf) {
    const surface = this.offsets?.[iStep]?.[iSurf];
    if (!surface?.nVerts) {
      return null;
    }
    const { nVerts, nTris, verticesOffset, indicesOffset } = surface;
    const vertices = new Float32Array(this.data, verticesOffset, nVerts * 3);
    const indices = new Uint32Array(this.data, indicesOffset, nTris * 3);

    // TM3 has no encoding flag. Cuts use the first field exactly as stored.
    // Only the texture coordinate depends on vScale, in those same units.
    const field = surface.values[0];
    const values = new Float32Array(this.data, field.offset, nVerts);
    const [min, max] = this.vScale;
    const span = max - min || 1;
    const uvs = new Float32Array(nVerts * 2);
    for (let i = 0; i < nVerts; i++) {
      uvs[2 * i] = (values[i] - min) / span;
      uvs[2 * i + 1] = 0.5;
    }
    return { vertices, indices, values, uvs, nVerts, nTris };
  }

  clearSurface() {
    for (const cut of this.cuts) {
      this.boardServices.scheduler?.cancelJob(cut.jobKey);
      clearMeshCutGuide(this, cut);
      cut.surfaces = [];
      this.publishCut(cut, []);
    }
    this.surfaceData = null;
    this.bounds = null;
    this.twoD = false;
    this.nSteps = 0;
    this.nSurfs = 0;
    this.offsets = [];
    this.clearMeshes();
    this.cutLineMeshes.forEach((_, name) => this.removeCutLineMesh(name));
    this.textureLUT?.dispose?.();
    this.textureLUT = null;
    this.overlay?.selectAll("*").remove();
  }

  remove() {
    this.releaseCutDrag?.();
    this.clearSurface();
    super.remove();
  }

  addAxes() {
    if (!this.layout.showXAxis && !this.layout.showYAxis) {
      return;
    }
    if (!this.twoD || !this.camera) {
      this.overlay?.selectAll(".x-axis, .y-axis").remove();
      return;
    }
    const { position, right, top, zoom } = this.camera;
    const xRangeVisible = [position.y - right / zoom, position.y + right / zoom];
    const yRangeVisible = [position.z - top / zoom, position.z + top / zoom];
    this.xRangeVisible = xRangeVisible;
    this.yRangeVisible = yRangeVisible;

    const xScale = d3.scaleLinear().domain(xRangeVisible).range([0, this.plotAreaWidth]);
    const yScale = d3.scaleLinear().domain(yRangeVisible).range([this.plotAreaHeight, 0]);
    const overlay = this.overlay;
    const standOff = 2;

    if (this.layout.showXAxis) {
      const xAxis = d3.axisBottom(xScale);
      if (this.layout.xTickNumber) xAxis.ticks(this.layout.xTickNumber);
      let gX = overlay.select(".x-axis");
      if (gX.empty()) {
        gX = overlay
          .append("g")
          .attr("class", "x-axis")
          .attr("transform", `translate(${this.marginTotal.left},${this.plotAreaHeight + standOff})`)
          .style("pointer-events", "bounding-box")
          .call(xAxis);
        gX.selectAll(".tick").style("pointer-events", "none");
        gX.selectAll(".tick text").style("cursor", "default").style("user-select", "none");
        gX.style("cursor", "grab");
        gX.append("text")
          .attr("class", "x-axis-text")
          .attr("fill", "#000")
          .attr("x", this.plotAreaWidth)
          .attr("y", this.marginTotal.bottom - 5)
          .attr("text-anchor", "end")
          .style("pointer-events", "none")
          .style("user-select", "none")
          .text(this.layout.xAxisLabel);
      } else {
        gX
          .attr("transform", `translate(${this.marginTotal.left},${this.plotAreaHeight + standOff})`)
          .call(xAxis);
        gX.select(".x-axis-text").attr("x", this.plotAreaWidth);
      }
    }

    if (this.layout.showYAxis) {
      const yAxis = d3.axisLeft(yScale);
      if (this.layout.yTickNumber) yAxis.ticks(this.layout.yTickNumber);
      let gY = overlay.select(".y-axis");
      if (gY.empty()) {
        gY = overlay
          .append("g")
          .attr("class", "y-axis")
          .attr("transform", `translate(${this.marginTotal.left - standOff},0)`)
          .style("pointer-events", "bounding-box")
          .call(yAxis);
        gY.selectAll(".tick").style("pointer-events", "none");
        gY.selectAll(".tick text").style("cursor", "default").style("user-select", "none");
        gY.style("cursor", "grab");
        gY
          .append("text")
          .attr("fill", "#000")
          .attr("transform", "rotate(-90)")
          .attr("x", 0)
          .attr("y", -this.marginTotal.left + 15)
          .attr("text-anchor", "end")
          .style("pointer-events", "none")
          .style("user-select", "none")
          .text(this.layout.yAxisLabel);
      } else {
        gY.attr("transform", `translate(${this.marginTotal.left - standOff},0)`).call(yAxis);
      }
    }
  }

  addColorBar() {
    if (!this.layout.showColorBar || !this.colorScale) return;
    const overlay = this.overlay;
    const scaleHeight = this.plotAreaHeight / 2;
    const colorScale = this.colorScale;
    const vScale = this.vScale;

    let defs = overlay.select("defs");
    if (defs.empty()) defs = overlay.append("defs");
    const gradientId = `${this.id}-colorbar-gradient`;
    let gradient = defs.select(`#${gradientId}`);
    if (gradient.empty()) {
      gradient = defs.append("linearGradient").attr("id", gradientId).attr("x1", "0%").attr("y1", "100%").attr("x2", "0%").attr("y2", "0%");
    }
    gradient.selectAll("stop").remove();
    const nStops = 10;
    for (let i = 0; i <= nStops; i++) {
      const t = i / nStops;
      gradient.append("stop").attr("offset", `${t * 100}%`).attr("stop-color", colorScale(t));
    }

    let g = overlay.select(".color-bar");
    if (g.empty()) {
      g = overlay.append("g").attr("class", "color-bar");
    }

    const x = this.plotAreaWidth + this.marginTotal.left + 10;
    const y = this.plotAreaHeight / 4;
    const width = 20;
    g.selectAll("rect.color-bar-rect")
      .data([null])
      .join("rect")
      .attr("class", "color-bar-rect")
      .attr("x", x)
      .attr("y", y)
      .attr("width", width)
      .attr("height", scaleHeight)
      .style("fill", `url(#${gradientId})`)
      .style("stroke", "black")
      .style("stroke-width", 1);

    const vAxisScale = d3.scaleLinear().domain(vScale).range([scaleHeight + y, y]);
    const vAxis = d3.axisRight(vAxisScale).ticks(5);
    g.selectAll("g.color-bar-axis")
      .data([null])
      .join("g")
      .attr("class", "color-bar-axis")
      .attr("transform", `translate(${x + width},0)`)
      .call(vAxis);
  }

  clearMeshes() {
    this.meshUuids.forEach((uuid) => {
      const old = this.scene.getObjectByProperty("uuid", uuid);
      if (!old) return;
      old.geometry?.dispose?.();
      if (Array.isArray(old.material)) old.material.forEach((m) => m?.dispose?.());
      else old.material?.dispose?.();
      this.scene.remove(old);
    });
    this.meshUuids = [];
  }

  initCuts() {
    const names = new Set();
    for (const spec of this.layout.cuts) {
      const dimensionName = spec.dimensionName ?? "dim1";
      if (names.has(dimensionName)) {
        continue;
      }
      names.add(dimensionName);
      this.cuts.push({
        type: "x",
        dataStoreName: "cutData",
        ...spec,
        dimensionName,
        jobKey: `cut-eval:${this.boxId}:${dimensionName}`,
        surfaces: [],
        published: false,
        brushing: false,
      });
    }
  }

  prepareCut(cut, surfaces) {
    this.removeCutLineMesh(cut.dimensionName);
    cut.surfaces = surfaces.map((surface) => indexCutSurface(surface, cut.type));

    // Preserve the historical mean of the surface means, regardless of mesh density.
    // An existing shared value or an explicit zero takes precedence.
    if (cut.value == null) {
      cut.value = d3.mean(cut.surfaces, (surface) => d3.mean(surface.zp));
      const set = this.contextEvents.dimensions?.set;
      if (set) {
        set.state = {
          name: cut.dimensionName,
          dimensionState: { value: cut.value, brushing: false },
        };
        return;
      }
    }
    const dimension = this.contextState?.dimensions?.find((d) => d.name === cut.dimensionName);
    this.onCutDimensionChange(cut.dimensionName, dimension?.state ?? cut);
  }

  onCutDimensionChange(name, { value, brushing = false }) {
    const cut = this.cuts.find((entry) => entry.dimensionName === name);
    if (!cut || this.removed) {
      return;
    }
    cut.value = value;
    cut.brushing = brushing;
    if (!cut.surfaces.length) {
      return;
    }

    if (this.previewOnly(cut)) {
      // A new drag can start while the previous release is still queued.
      this.boardServices.scheduler?.cancelJob(cut.jobKey);
      this.removeCutLineMesh(name);
      previewMeshCut(this, cut);
      this.requestRender();
      return;
    }
    this.scheduleCutEvaluation(name);
  }

  previewOnly(cut) {
    const live = cut.cutWhileBrushing ?? this.layout.cutWhileBrushing;
    return cut.brushing && !live;
  }

  /** The profile and the scene share edge weights. Each profile segment contains
   * two [distance, value] samples. Positions receive the two corresponding XYZ triples. */
  getCutLine(cut, positions) {
    const profile = [];
    for (const surface of cut.surfaces) {
      const segments = getLine(surface, surface.tree, cut.value, positions);
      for (const segment of segments) {
        profile.push(segment);
      }
    }
    return profile;
  }

  scheduleCutEvaluation(dimensionName) {
    const cut = this.cuts.find((entry) => entry.dimensionName === dimensionName);
    const scheduler = this.boardServices.scheduler;
    if (!cut || !scheduler || this.removed || !cut.surfaces.length) {
      return;
    }

    const surfaces = cut.surfaces;
    scheduler.scheduleJob(cut.jobKey, () => {
      if (this.removed || surfaces !== cut.surfaces || this.data !== this.surfaceData) {
        return;
      }
      // The scheduler may already have taken a snapshot when the next drag starts.
      if (this.previewOnly(cut)) {
        return;
      }
      const positions = [];
      const profile = this.getCutLine(cut, positions);
      clearMeshCutGuide(this, cut);
      this.updateCutLines(cut, positions);
      this.publishCut(cut, profile);
      this.requestRender();
    });
  }

  publishCut(cut, profile) {
    const save = this.contextEvents.derivedData?.save;
    if (!save || !cut.dataStoreName) {
      return;
    }
    // A cut that never met the surface needs no row. Clear a previous result
    // when a cut moves outside the mesh or the source becomes empty.
    if (!profile.length && !cut.published) {
      return;
    }
    cut.published = profile.length > 0;
    save.state = { name: cut.dataStoreName, itemId: this.itemId, data: profile };
  }

  updateCutLines(cut, positions) {
    this.removeCutLineMesh(cut.dimensionName);
    if (!positions.length) {
      return;
    }
    // The spatial index visits triangles in arbitrary order. Connecting consecutive
    // hits would draw spurious lines across holes and between separate surfaces.
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);
    const material = new LineMaterial({
      color: cut.brushing ? 0x42d4f5 : 0xd0d5db,
      linewidth: 3,
      depthTest: false,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
    });
    material.resolution.set(this.plotAreaWidth, this.plotAreaHeight);

    const line = new LineSegments2(geometry, material);
    line.renderOrder = 2;
    this.cutLineMeshes.set(cut.dimensionName, line);
    this.scene.add(line);
  }

  removeCutLineMesh(name) {
    const existing = this.cutLineMeshes.get(name);
    if (!existing) return;
    existing.geometry?.dispose?.();
    if (Array.isArray(existing.material)) existing.material.forEach((m) => m?.dispose?.());
    else existing.material?.dispose?.();
    this.scene.remove(existing);
    this.cutLineMeshes.delete(name);
  }
}

export { TriMesh3D };
