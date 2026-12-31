// Display the first timestep of a TM3 mesh on the shared WebGL canvas.
//
// TriMesh3D reads the surface geometry and first field, colours the triangles
// and publishes the profiles corresponding to the cut lines in the scene.

import * as THREE from "three";
import { WebGLPlotBase } from "./WebGLPlotBase.js";
import { interpolateSpectral } from "d3-scale-chromatic";
import * as d3 from "d3v7";
import { getLine, indexCutSurface } from "./cutQuadTrees.js";
import { disposeMesh } from "./disposeMesh.js";
import { bindMeshCutDrag, clearMeshCutGuide, previewMeshCut } from "./meshCutGuide.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

class TriMesh3D extends WebGLPlotBase {
  static componentType = "TriMesh3D";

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

    const dimensionValues = this.bindDimensions({
      role: "cuts",
      names: initialValues.keys(),
      initialValues,
      onChange: this.onCutDimensionChange,
    });
    for (const cut of this.cuts) {
      cut.value = dimensionValues.get(cut.dimensionName) ?? cut.value;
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

    // Look along negative X. World Y runs across the screen and Z points up.
    const centre = this.bounds.getCenter(new THREE.Vector3());
    const size = this.bounds.getSize(new THREE.Vector3());
    // Keep a non-zero camera distance even for a section with zero span.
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

    // A degenerate axis borrows the other span, or one world unit for a point.
    const size = this.bounds.getSize(new THREE.Vector3());
    let viewWidth = size.y || size.z || 1;
    let viewHeight = size.z || size.y || 1;

    // Expand the view to fit the plot while keeping equal pixels per world unit.
    if (this.layout.twoDSameScale) {
      const plotAspect = this.plotAreaWidth / Math.max(1, this.plotAreaHeight);
      if (plotAspect <= 0) {
        return;
      }
      viewHeight = Math.max(viewHeight, viewWidth / plotAspect);
      viewWidth = viewHeight * plotAspect;
    }

    this.camera.left = -viewWidth / 2;
    this.camera.right = viewWidth / 2;
    this.camera.top = viewHeight / 2;
    this.camera.bottom = -viewHeight / 2;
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

    // Use the combined bounds. Several flat sections can form a 3D stack.
    const surfaces = this.buildMeshesForStep(0);
    const bounds = new THREE.Box3();
    for (const surface of surfaces) {
      bounds.union(surface.bounds);
    }
    if (bounds.isEmpty()) {
      this.clearSurface();
      return;
    }

    const constantX = bounds.min.x === bounds.max.x;
    const projectionChanged = this.camera && Boolean(this.camera.isOrthographicCamera) !== constantX;
    if (projectionChanged || (constantX && !this.bounds?.equals(bounds))) {
      this.releaseCamera();
    }
    this.bounds = bounds;
    this.twoD = constantX;
    this.ensureCamera();
    this.ensureControls();

    this.surfaceData = this.data;
    this.newData = false;

    // Recolouring a surface leaves the cut coordinates and field samples unchanged.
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

    // The texture is one row of RGBA samples spanning both ends of the colour map.
    const textureWidth = 512;
    const textureHeight = 1;
    const rgba = new Uint8Array(4 * textureWidth * textureHeight);
    let offset = 0;
    for (let i = 0; i < textureWidth; i++) {
      const t = i / (textureWidth - 1);
      const rgb = d3.rgb(color(t));
      rgba[offset++] = rgb.r;
      rgba[offset++] = rgb.g;
      rgba[offset++] = rgb.b;
      rgba[offset++] = 255;
    }

    this.textureLUT = new THREE.DataTexture(
      rgba,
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
      const surface = this.getSurface(iStep, iSurf);
      if (!surface) {
        continue;
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(surface.vertices, 3));
      geometry.setAttribute("uv", new THREE.BufferAttribute(surface.uvs, 2));
      geometry.setIndex(new THREE.BufferAttribute(surface.indices, 1));
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      surfaces.push({ ...surface, bounds });

      const materialOptions = {
        side: THREE.DoubleSide,
        map: this.textureLUT,
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: THREE.NotEqualStencilFunc,
      };
      let material;
      if (bounds.min.x === bounds.max.x) {
        // A head-on specular highlight can hide the entire field on a flat section.
        material = new THREE.MeshBasicMaterial({ ...materialOptions, toneMapped: false });
      } else {
        geometry.computeVertexNormals();
        material = new THREE.MeshPhongMaterial({
          ...materialOptions,
          shininess: 60,
          specular: new THREE.Color(0xffffff),
        });
      }

      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = 1;
      this.meshUuids.push(mesh.uuid);
      this.scene.add(mesh);
    }
    return surfaces;
  }

  /**
   * Index all TM3 steps before replacing the current mesh. Offsets are in bytes
   * from the start of the file. The samples stay in the original buffer.
   */
  getOffsets() {
    const buffer = this.data;
    if (!buffer) {
      return;
    }

    const nameBytes = 96;
    const countBytes = Int32Array.BYTES_PER_ELEMENT;
    const floatBytes = Float32Array.BYTES_PER_ELEMENT;
    const indexBytes = Uint32Array.BYTES_PER_ELEMENT;
    let nextByte = 0;

    function takeBytes(byteCount, block) {
      const start = nextByte;
      nextByte += byteCount;
      if (nextByte > buffer.byteLength) {
        throw new RangeError(`TM3 has incomplete ${block} at byte ${start}`);
      }
      return start;
    }

    function readName() {
      const start = takeBytes(nameBytes, "name");
      const bytes = new Uint8Array(buffer, start, nameBytes);
      const paddedName = String.fromCharCode(...bytes);
      return paddedName.split("\u0000")[0].trim();
    }

    const headerOffset = takeBytes(2 * countBytes, "file header");
    const [nSteps, nSurfs] = new Int32Array(buffer, headerOffset, 2);
    if (nSteps < 0 || nSurfs < 0) {
      throw new RangeError("TM3 has a negative step or surface count");
    }

    const offsets = [];
    for (let iStep = 0; iStep < nSteps && nSurfs > 0; iStep++) {
      const surfaces = [];
      for (let iSurf = 0; iSurf < nSurfs; iSurf++) {
        const name = readName();
        const countsOffset = takeBytes(3 * countBytes, "surface counts");
        const [nVerts, storedTriangles, nValues] = new Int32Array(buffer, countsOffset, 3);
        if (nVerts < 0 || storedTriangles < 0 || nValues < 0) {
          throw new RangeError(`TM3 has a negative count on surface ${name} at step ${iStep}`);
        }
        if (nVerts > 0 && !nValues) {
          throw new RangeError(`TM3 has no field on surface ${name} at step ${iStep}`);
        }

        // Maximum radius followed by the lower and upper bounds on each world axis.
        const boundsOffset = takeBytes(7 * floatBytes, "surface bounds");
        const bounds = new Float32Array(buffer, boundsOffset, 7);

        // A zero triangle count on a later step reuses this surface's step-zero
        // geometry. Its field headers and samples still belong to the current step.
        let verticesOffset;
        let indicesOffset;
        let nTris = storedTriangles;
        if (nVerts > 0 && storedTriangles === 0) {
          const initialSurface = offsets[0]?.[iSurf];
          if (!initialSurface?.nTris) {
            throw new RangeError(`TM3 is missing geometry for surface ${name} at step 0`);
          }
          if (nVerts !== initialSurface.nVerts) {
            throw new RangeError(
              `TM3 vertex count changed for fixed surface ${name} at step ${iStep}`
            );
          }

          verticesOffset = initialSurface.verticesOffset;
          indicesOffset = initialSurface.indicesOffset;
          nTris = initialSurface.nTris;
        } else {
          verticesOffset = takeBytes(nVerts * 3 * floatBytes, "vertices");
          indicesOffset = takeBytes(nTris * 3 * indexBytes, "triangle indices");
        }

        const values = [];
        for (let iValue = 0; iValue < nValues; iValue++) {
          const fieldName = readName();
          const rangeOffset = takeBytes(2 * floatBytes, "field range");
          const range = new Float32Array(buffer, rangeOffset, 2);
          const offset = takeBytes(nVerts * floatBytes, `values for ${fieldName} at step ${iStep}`);
          values.push({ name: fieldName, range, offset });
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
    const field = surface.values[0];
    const values = new Float32Array(this.data, field.offset, nVerts);

    // Map the colour limits to U, using a unit span for coincident limits.
    // V stays at the centre of the texture's single row.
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

    // The orthographic camera looks along negative X. Only the vertical SVG
    // pixel range runs in the opposite direction to its world coordinate.
    const { position, right, top, zoom } = this.camera;
    const visibleY = [position.y - right / zoom, position.y + right / zoom];
    const visibleZ = [position.z - top / zoom, position.z + top / zoom];
    this.xRangeVisible = visibleY;
    this.yRangeVisible = visibleZ;

    const xScale = d3.scaleLinear().domain(visibleY).range([0, this.plotAreaWidth]);
    const yScale = d3.scaleLinear().domain(visibleZ).range([this.plotAreaHeight, 0]);
    const overlay = this.overlay;
    const axisGapPx = 2;

    if (this.layout.showXAxis) {
      const xAxis = d3.axisBottom(xScale);
      if (this.layout.xTickNumber) {
        xAxis.ticks(this.layout.xTickNumber);
      }

      const bottomPx = this.plotAreaHeight + axisGapPx;
      const transform = `translate(${this.marginTotal.left},${bottomPx})`;
      let xAxisGroup = overlay.select(".x-axis");
      if (xAxisGroup.empty()) {
        xAxisGroup = overlay
          .append("g")
          .attr("class", "x-axis")
          .attr("transform", transform)
          .style("pointer-events", "bounding-box")
          .call(xAxis);
        styleAxisTicks(xAxisGroup);

        xAxisGroup.append("text")
          .attr("class", "x-axis-text")
          .attr("fill", "#000")
          .attr("x", this.plotAreaWidth)
          .attr("y", this.marginTotal.bottom - 5)
          .attr("text-anchor", "end")
          .style("pointer-events", "none")
          .style("user-select", "none")
          .text(this.layout.xAxisLabel);
      } else {
        xAxisGroup.attr("transform", transform).call(xAxis);
        xAxisGroup.select(".x-axis-text").attr("x", this.plotAreaWidth);
      }
    }

    if (this.layout.showYAxis) {
      const yAxis = d3.axisLeft(yScale);
      if (this.layout.yTickNumber) {
        yAxis.ticks(this.layout.yTickNumber);
      }

      const leftPx = this.marginTotal.left - axisGapPx;
      const transform = `translate(${leftPx},0)`;
      let yAxisGroup = overlay.select(".y-axis");
      if (yAxisGroup.empty()) {
        yAxisGroup = overlay
          .append("g")
          .attr("class", "y-axis")
          .attr("transform", transform)
          .style("pointer-events", "bounding-box")
          .call(yAxis);
        styleAxisTicks(yAxisGroup);

        yAxisGroup.append("text")
          .attr("fill", "#000")
          .attr("transform", "rotate(-90)")
          .attr("x", 0)
          .attr("y", -this.marginTotal.left + 15)
          .attr("text-anchor", "end")
          .style("pointer-events", "none")
          .style("user-select", "none")
          .text(this.layout.yAxisLabel);
      } else {
        yAxisGroup.attr("transform", transform).call(yAxis);
      }
    }
  }

  addColorBar() {
    if (!this.layout.showColorBar || !this.colorScale) {
      return;
    }

    const overlay = this.overlay;
    const heightPx = this.plotAreaHeight / 2;
    const colorScale = this.colorScale;
    const vScale = this.vScale;

    let defs = overlay.select("defs");
    if (defs.empty()) {
      defs = overlay.append("defs");
    }

    const gradientId = `${this.id}-colorbar-gradient`;
    let gradient = defs.select(() => this.ownerDocument.getElementById(gradientId));
    if (gradient.empty()) {
      gradient = defs.append("linearGradient")
        .attr("id", gradientId)
        .attr("x1", "0%")
        .attr("y1", "100%")
        .attr("x2", "0%")
        .attr("y2", "0%");
    }

    // Sample the same palette as the mesh. The tick labels use the stored field units.
    gradient.selectAll("stop").remove();
    const intervals = 10;
    for (let i = 0; i <= intervals; i++) {
      const t = i / intervals;
      gradient.append("stop")
        .attr("offset", `${t * 100}%`)
        .attr("stop-color", colorScale(t));
    }

    let colorBar = overlay.select(".color-bar");
    if (colorBar.empty()) {
      colorBar = overlay.append("g").attr("class", "color-bar");
    }

    const leftPx = this.plotAreaWidth + this.marginTotal.left + 10;
    const topPx = this.plotAreaHeight / 4;
    const widthPx = 20;
    colorBar.selectAll("rect.color-bar-rect")
      .data([null])
      .join("rect")
      .attr("class", "color-bar-rect")
      .attr("x", leftPx)
      .attr("y", topPx)
      .attr("width", widthPx)
      .attr("height", heightPx)
      .style("fill", `url(#${gradientId})`)
      .style("stroke", "black")
      .style("stroke-width", 1);

    const fieldScale = d3.scaleLinear().domain(vScale).range([heightPx + topPx, topPx]);
    const fieldAxis = d3.axisRight(fieldScale).ticks(5);
    colorBar.selectAll("g.color-bar-axis")
      .data([null])
      .join("g")
      .attr("class", "color-bar-axis")
      .attr("transform", `translate(${leftPx + widthPx},0)`)
      .call(fieldAxis);
  }

  clearMeshes() {
    this.meshUuids.forEach((uuid) => {
      const mesh = this.scene.getObjectByProperty("uuid", uuid);
      if (mesh) {
        disposeMesh(this.scene, mesh);
      }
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

    // Each surface contributes one mean, regardless of its vertex count.
    // A shared or explicit value, including zero, takes precedence.
    if (cut.value == null) {
      const surfaceMean = (surface) => d3.mean(surface.zp);
      cut.value = d3.mean(cut.surfaces, surfaceMean);
      const setDimension = this.contextEvents.dimensions?.set;
      if (setDimension) {
        setDimension.state = {
          name: cut.dimensionName,
          dimensionState: { value: cut.value, brushing: false },
        };
        return;
      }
    }

    const dimension = this.contextState?.dimensions?.find((entry) => {
      return entry.name === cut.dimensionName;
    });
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

  /**
   * Each segment has two [profile coordinate, field value] samples. The same edge weights
   * give the two world-space XYZ triples appended to positions.
   */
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

    const scheduledSurfaces = cut.surfaces;
    scheduler.scheduleJob(cut.jobKey, () => {
      // A replacement mesh invalidates the queued intersection.
      if (this.removed || scheduledSurfaces !== cut.surfaces || this.data !== this.surfaceData) {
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
    const saveDerivedData = this.contextEvents.derivedData?.save;
    if (!saveDerivedData || !cut.dataStoreName) {
      return;
    }

    // A cut that never met the surface needs no row. Clear a previous result
    // when a cut moves outside the mesh or the source becomes empty.
    if (!profile.length && !cut.published) {
      return;
    }
    cut.published = profile.length > 0;
    saveDerivedData.state = { name: cut.dataStoreName, itemId: this.itemId, data: profile };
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
    const line = this.cutLineMeshes.get(name);
    if (!line) {
      return;
    }
    disposeMesh(this.scene, line);
    this.cutLineMeshes.delete(name);
  }
}

function styleAxisTicks(axisGroup) {
  axisGroup.selectAll(".tick").style("pointer-events", "none");
  axisGroup.selectAll(".tick text")
    .style("cursor", "default")
    .style("user-select", "none");
  axisGroup.style("cursor", "grab");
}

export { TriMesh3D };
