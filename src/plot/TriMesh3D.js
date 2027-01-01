// Display the first timestep of a TM3 mesh in a supplied WebGL scene.
//
// Renderer colours the first field and draws the cut segments. Component
// manages the view, shared dimensions and the profiles published to the board.

import * as THREE from "three";
import { WebGLPlotBase } from "./WebGLPlotBase.js";
import { interpolateSpectral } from "d3-scale-chromatic";
import * as d3 from "d3v7";
import { getLine, indexCutSurface } from "./cutQuadTrees.js";
import { drawAxes, svgMargin } from "./rendering/svgAxes.js";
import { disposeMesh } from "./disposeMesh.js";
import { bindMeshCutDrag, clearMeshCutGuide, previewMeshCut } from "./meshCutGuide.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { Source } from "../core/model/Source.js";
import { commonLayout, emptyState, margin, modelData, nonblank } from "./plotSchema.js";

export const type = "TriMesh3D";
export const title = "3D mesh viewer";
export const sourceType = "triMesh";
export const surface = "webgl";
export { modelTemplate as templateSchema } from "./plotSchema.js";

const flag = { type: "boolean" };
const ticks = { type: "integer", minimum: 1, maximum: 50 };
export const schema = {
  data: modelData,
  layout: {
    type: "object",
    additionalProperties: false,
    properties: {
      ...commonLayout,
      margin: { ...margin, required: ["top", "right", "bottom", "left"] },
      filterId: nonblank,
      cameraSync: flag,
      twoDSameScale: flag,
      showXAxis: flag,
      showYAxis: flag,
      showColorBar: flag,
      xLabel: { type: "string" },
      yLabel: { type: "string" },
      xAxisLabel: { type: "string" },
      yAxisLabel: { type: "string" },
      xTickNumber: ticks,
      yTickNumber: ticks,
      vScale: { type: "array", minItems: 2, maxItems: 2, items: { type: "number" } },
      cutWhileBrushing: flag,
      cuts: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            type: { enum: ["x", "y", "r", "theta"] },
            dimensionName: nonblank,
            dataStoreName: nonblank,
            value: { type: "number" },
            cutWhileBrushing: flag,
          },
        },
      },
    },
  },
  state: emptyState,
};

export function prepareInputs(inputs, resources) {
  const cuts = inputs.layout?.cuts ?? [];
  const names = new Set(cuts.map(cut => cut.dimensionName ?? "dim1"));
  if (names.size !== cuts.length) {
    throw new TypeError("Expected distinct dimension names in layout.cuts.");
  }
  if (resources && inputs.data.sourceId) {
    return { ...inputs, source: Source.resolve(inputs.data, resources, sourceType, loadData) };
  }
  return inputs;
}

export async function loadData(data, readAsset, signal) {
  const buffer = await readAsset(data.url, signal);
  readTM3(buffer);
  return buffer;
}

/**
 * Check all TM3 steps before replacing a mesh. Byte offsets and typed views
 * keep the samples in the original buffer, including reused geometry.
 */
export function readTM3(buffer) {
  if (Object.prototype.toString.call(buffer) !== "[object ArrayBuffer]") {
    throw new TypeError("Expected an ArrayBuffer of TM3 data.");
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

  function readFloats(count, block) {
    const start = takeBytes(count * floatBytes, block);
    const values = new Float32Array(buffer, start, count);
    for (let i = 0; i < count; i++) {
      if (!Number.isFinite(values[i])) {
        throw new RangeError(`TM3 has non-finite ${block} at byte ${start + i * floatBytes}`);
      }
    }
    return values;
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
      const bounds = readFloats(7, "surface bounds");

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
        verticesOffset = readFloats(3 * nVerts, "vertices").byteOffset;
        indicesOffset = takeBytes(nTris * 3 * indexBytes, "triangle indices");
        const indices = new Uint32Array(buffer, indicesOffset, 3 * nTris);
        for (let i = 0; i < indices.length; i++) {
          if (indices[i] >= nVerts) {
            throw new RangeError(`TM3 triangle index out of range on ${name} at step ${iStep}`);
          }
        }
      }

      const values = [];
      for (let iValue = 0; iValue < nValues; iValue++) {
        const fieldName = readName();
        const range = readFloats(2, "field range");
        const samples = readFloats(nVerts, `values for ${fieldName} at step ${iStep}`);
        values.push({ name: fieldName, range, offset: samples.byteOffset });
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
  if (nextByte !== buffer.byteLength) {
    throw new RangeError(`TM3 has unexpected trailing bytes at byte ${nextByte}`);
  }

  function getSurface(iStep, iSurf, vScale = [0, 1]) {
    const surface = offsets[iStep]?.[iSurf];
    if (!surface?.nVerts) {
      return null;
    }

    const { nVerts, nTris, verticesOffset, indicesOffset } = surface;
    const vertices = new Float32Array(buffer, verticesOffset, nVerts * 3);
    const indices = new Uint32Array(buffer, indicesOffset, nTris * 3);

    // TM3 has no encoding flag. Cuts use the first field exactly as stored.
    const field = surface.values[0];
    const values = new Float32Array(buffer, field.offset, nVerts);

    // Map the colour limits to U, using a unit span for coincident limits.
    // V stays at the centre of the texture's single row.
    const [min, max] = vScale;
    const span = max - min || 1;
    const uvs = new Float32Array(nVerts * 2);
    for (let i = 0; i < nVerts; i++) {
      uvs[2 * i] = (values[i] - min) / span;
      uvs[2 * i + 1] = 0.5;
    }
    return { vertices, indices, values, uvs, nVerts, nTris };
  }

  return { data: buffer, nSteps, nSurfs, offsets, getSurface };
}

export class Renderer {
  constructor({ scene, element }) {
    this.scene = scene;
    this.overlay = element ? d3.select(element).append("g").attr("class", "tri-mesh") : null;
    this.tm3 = null;
    this.bounds = null;
    this.meshes = [];
    this.surfaces = [];
    this.textureLUT = null;
    this.cutLineMeshes = new Map();
  }

  /** Supply resolved TM3 bytes. Set newData when replacing samples in place. */
  update({ data, layout = {}, newData = false }) {
    if (!this.scene) {
      return;
    }
    if (data == null || data.byteLength === 0) {
      this.clear();
      return;
    }

    const dataChanged = newData || data !== this.tm3?.data;
    const [min, max] = layout.vScale ?? [0, 1];
    // Validate before replacing a drawing. Recolouring retains its cut lines.
    const tm3 = dataChanged ? readTM3(data) : this.tm3;
    this.layout = layout;
    const sameScale = min === this.vScale?.[0] && max === this.vScale?.[1];
    if (!dataChanged && sameScale && this.colourMap === layout.colourMap) {
      return;
    }
    this.clear({ keepCuts: !dataChanged });
    if (!tm3.nSteps || !tm3.nSurfs) {
      return;
    }
    this.tm3 = tm3;
    this.prepareColorScale(layout);
    this.buildMeshesForStep(0);
  }

  prepareColorScale(layout) {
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
    // Use the combined bounds. Several flat sections can form a 3D stack.
    const extent = new THREE.Box3();
    for (let iSurf = 0; iSurf < this.tm3.nSurfs; iSurf++) {
      const surface = this.tm3.getSurface(iStep, iSurf, this.vScale);
      if (!surface) {
        continue;
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(surface.vertices, 3));
      geometry.setAttribute("uv", new THREE.BufferAttribute(surface.uvs, 2));
      geometry.setIndex(new THREE.BufferAttribute(surface.indices, 1));
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      extent.union(bounds);
      this.surfaces.push(surface);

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
      this.meshes.push(mesh);
      this.scene.add(mesh);
    }
    this.bounds = extent.isEmpty() ? null : extent;
  }

  /** Project the optional SVG overlay after the host frames or moves its camera. */
  updateView({ camera, width, height, margin = this.layout?.margin ?? svgMargin }) {
    if (!this.overlay || !this.bounds) {
      return;
    }

    const { layout, overlay } = this;
    overlay.attr("transform", `translate(${margin.left},0)`);
    const planar = this.bounds.min.x === this.bounds.max.x;
    if (planar && camera?.isOrthographicCamera && (layout.showXAxis || layout.showYAxis)) {
      // Looking along negative X puts Y across the screen and Z upwards.
      const { position, right, top, zoom } = camera;
      const visibleY = [position.y - right / zoom, position.y + right / zoom];
      const visibleZ = [position.z - top / zoom, position.z + top / zoom];
      const { xAxis, yAxis } = drawAxes(overlay, {
        x: d3.scaleLinear().domain(visibleY).range([0, width]),
        y: d3.scaleLinear().domain(visibleZ).range([height, 0]),
        xLabel: layout.xAxisLabel,
        yLabel: layout.yAxisLabel,
        layout: { ...layout, margin, grid: false },
      });
      if (!layout.showXAxis) {
        xAxis.remove();
      }
      if (!layout.showYAxis) {
        yAxis.remove();
      }
    } else {
      overlay.selectAll(".axis-x, .axis-y").remove();
    }

    if (layout.showColorBar) {
      this.drawColorBar(width, height);
    } else {
      overlay.select(".color-bar").remove();
    }
  }

  drawColorBar(width, height) {
    const barWidth = 20;
    const barHeight = height / 2;
    const bar = this.overlay.selectAll(".color-bar").data([null]).join("g")
      .attr("class", "color-bar")
      .attr("transform", `translate(${width + 10},${height / 4})`);

    // Sample the mesh palette and label it in the original field units.
    const gradientId = `tm3-${this.textureLUT.uuid}`;
    const gradient = bar.selectAll("defs").data([null]).join("defs")
      .selectAll("linearGradient").data([null]).join("linearGradient")
      .attr("id", gradientId)
      .attr("x1", "0%")
      .attr("y1", "100%")
      .attr("x2", "0%")
      .attr("y2", "0%");
    gradient.selectAll("stop").data(d3.ticks(0, 1, 10)).join("stop")
      .attr("offset", t => t)
      .attr("stop-color", t => this.colorScale(t));

    bar.selectAll("rect").data([null]).join("rect")
      .attr("class", "color-bar-rect")
      .attr("width", barWidth)
      .attr("height", barHeight)
      .attr("fill", `url(#${gradientId})`)
      .attr("stroke", "currentColor");

    const fieldScale = d3.scaleLinear().domain(this.vScale).range([barHeight, 0]);
    bar.selectAll(".color-bar-axis").data([null]).join("g")
      .attr("class", "color-bar-axis")
      .attr("transform", `translate(${barWidth},0)`)
      .call(d3.axisRight(fieldScale).ticks(5));
  }

  updateCutLines(cut, positions, width, height) {
    this.removeCutLineMesh(cut.dimensionName);
    if (!this.scene || !positions.length) {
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
    material.resolution.set(width, height);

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

  clear({ keepCuts = false } = {}) {
    for (const mesh of this.meshes) {
      disposeMesh(this.scene, mesh);
    }
    if (!keepCuts) {
      for (const name of this.cutLineMeshes.keys()) {
        this.removeCutLineMesh(name);
      }
    }
    this.overlay?.selectAll("*").remove();
    this.textureLUT?.dispose();
    this.textureLUT = null;
    this.colorScale = null;
    this.colourMap = null;
    this.tm3 = null;
    this.bounds = null;
    this.meshes = [];
    this.surfaces = [];
  }

  destroy() {
    this.clear();
    this.overlay?.remove();
    this.overlay = null;
    this.layout = null;
    this.scene = null;
  }
}

export class Component extends WebGLPlotBase {
  static componentType = type;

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
      this.marginAdd.top += this.layout.yLabel || this.layout.yAxisLabel ? 24 : 5;
    }
    if (this.layout.showColorBar) {
      this.marginAdd.right += 50;
    }

    this.meshRenderer = null;
    this.cuts = [];
  }

  get bounds() {
    return this.meshRenderer?.bounds ?? null;
  }

  get twoD() {
    return Boolean(this.bounds && this.bounds.min.x === this.bounds.max.x);
  }

  initBindings() {
    super.initBindings();
    this.meshRenderer = new Renderer({ scene: this.scene, element: this.overlay?.node() });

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
    // The initial target for a section is its centre, which may be off the origin.
    controls.saveState();
    if (this.twoD) {
      controls.enableRotate = false;
    }
  }

  resetView() {
    this.controls?.reset();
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
    this.meshRenderer?.updateView({
      camera: this.camera,
      width: this.plotAreaWidth,
      height: this.plotAreaHeight,
      margin: this.marginTotal,
    });
    for (const cut of this.cuts) {
      if (cut.guide) {
        previewMeshCut(this, cut);
      }
    }
  }

  updateContent() {
    const { data, layout, newData, meshRenderer } = this;
    if (!data?.byteLength) {
      meshRenderer.update({ data: null });
      this.clearCuts();
      return;
    }
    if (this.plotAreaWidth <= 0 || this.plotAreaHeight <= 0) {
      return;
    }

    const previous = meshRenderer.tm3;
    const previousBounds = this.bounds;
    meshRenderer.update({ data, layout, newData });
    this.newData = false;
    if (!this.bounds) {
      this.clearCuts();
      return;
    }

    const wasPlanar = Boolean(this.camera?.isOrthographicCamera);
    const projectionChanged = this.camera && wasPlanar !== this.twoD;
    if (projectionChanged || (wasPlanar && !previousBounds)) {
      this.releaseCamera();
    } else if (wasPlanar && !previousBounds.equals(this.bounds)) {
      // Follow the new section centre without losing the pan, zoom or reset view.
      const shift = this.bounds.getCenter(new THREE.Vector3());
      shift.sub(previousBounds.getCenter(new THREE.Vector3()));
      this.camera.position.add(shift);
      this.controls?.target.add(shift);
      this.controls?.position0.add(shift);
      this.controls?.target0.add(shift);
      this.resizeCamera();
      this.camera.updateMatrixWorld();
    }
    this.ensureCamera();
    this.ensureControls();

    // Recolouring a surface leaves the cut coordinates and field samples unchanged.
    if (previous !== meshRenderer.tm3) {
      for (const cut of this.cuts) {
        this.prepareCut(cut, meshRenderer.surfaces);
      }
    }
    this.onControlsChange();
  }

  clearCuts() {
    for (const cut of this.cuts) {
      this.boardServices.scheduler?.cancelJob(cut.jobKey);
      clearMeshCutGuide(this, cut);
      cut.surfaces = [];
      this.publishCut(cut, []);
    }
  }

  remove() {
    this.releaseCutDrag?.();
    this.clearCuts();
    this.meshRenderer?.destroy();
    this.meshRenderer = null;
    super.remove();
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
      this.meshRenderer.removeCutLineMesh(name);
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
      const stale = scheduledSurfaces !== cut.surfaces || this.data !== this.meshRenderer?.tm3?.data;
      if (this.removed || stale) {
        return;
      }

      // The scheduler may already have taken a snapshot when the next drag starts.
      if (this.previewOnly(cut)) {
        return;
      }

      const positions = [];
      const profile = this.getCutLine(cut, positions);

      clearMeshCutGuide(this, cut);
      this.meshRenderer.updateCutLines(cut, positions, this.plotAreaWidth, this.plotAreaHeight);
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
}
