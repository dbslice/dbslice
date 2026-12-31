// Display the visible tiles of a glTF dataset.
//
// Renderer holds parsed tiles in a supplied scene. Component owns the camera
// bindings and TileManager selects and loads the tiles for each manifest.

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { validateGLB } from "../filters/validateGLB.js";
import { Renderer as GLTFRenderer, disposeGLTF, parseGLB } from "./GLTFViewer.js";
import { commonLayout, emptyState, itemId, margin, nonblank } from "./plotSchema.js";
import { WebGLPlotBase } from "./WebGLPlotBase.js";

export const type = "ExtractTilesViewer";
export const surface = "webgl";

const vector = {
  type: "array",
  minItems: 3,
  maxItems: 3,
  items: { type: "number" },
};

const tiles = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["tileId", "url"],
    properties: {
      tileId: itemId,
      url: nonblank,
      parent: { anyOf: [itemId, { type: "null" }] },
      children: { type: "array", items: itemId, uniqueItems: true },
      z: { type: "integer", minimum: 0 },
      geometricError: { type: "number", minimum: 0 },
      aabbWorld: { type: "array", minItems: 2, maxItems: 2, items: vector },
    },
  },
};

const cartesian = {
  type: "object",
  minProperties: 1,
  additionalProperties: false,
  properties: { x: nonblank, y: nonblank, z: nonblank },
};
const coordinates = {
  oneOf: [
    cartesian,
    {
      type: "object",
      required: ["thetaX"],
      additionalProperties: false,
      properties: { thetaX: nonblank, r: nonblank, x: nonblank },
    },
    {
      type: "object",
      required: ["thetaZ"],
      additionalProperties: false,
      properties: { thetaZ: nonblank, r: nonblank, z: nonblank },
    },
  ],
};

export const schema = {
  data: {
    type: "object",
    additionalProperties: false,
    description: "Supply either tiles or a manifest containing tiles.",
    oneOf: [{ required: ["tiles"] }, { required: ["manifest"] }],
    properties: {
      tiles,
      manifest: {
        type: "object",
        additionalProperties: false,
        required: ["tiles"],
        properties: { tiles },
      },
    },
  },
  layout: {
    type: "object",
    additionalProperties: false,
    properties: {
      ...commonLayout,
      margin: { ...margin, required: ["top", "right", "bottom", "left"] },
      filterId: nonblank,
      cameraSync: { type: "boolean" },
      tileOptions: {
        type: "object",
        additionalProperties: false,
        properties: {
          sseRefine: { type: "number", minimum: 0 },
          maxConcurrent: { type: "integer", minimum: 1 },
          maxActiveTiles: { type: "integer", minimum: 1 },
        },
      },
      setCameraFromDimensions: {
        type: "object",
        additionalProperties: false,
        properties: {
          position: coordinates,
          target: coordinates,
          up: cartesian,
          zoom: nonblank,
          fov: nonblank,
        },
      },
    },
  },
  state: emptyState,
};

export function prepareInputs(inputs) {
  const { data } = inputs;
  const manifest = data.manifest ?? data;
  const path = data.manifest ? "data.manifest.tiles" : "data.tiles";
  const ids = new Set();
  for (const [index, tile] of manifest.tiles.entries()) {
    if (ids.has(tile.tileId)) {
      throw new TypeError(`Duplicate tileId at ${path}[${index}].tileId.`);
    }
    ids.add(tile.tileId);
    if (tile.aabbWorld) {
      const [min, max] = tile.aabbWorld;
      if (min.some((value, axis) => value > max[axis])) {
        throw new TypeError(`Expected ordered bounds at ${path}[${index}].aabbWorld.`);
      }
    }
  }

  // References can point to later entries. Keep numeric and string IDs distinct.
  for (const [index, tile] of manifest.tiles.entries()) {
    if (tile.parent != null && (tile.parent === tile.tileId || !ids.has(tile.parent))) {
      throw new TypeError(`Invalid parent at ${path}[${index}].parent.`);
    }
    for (const child of tile.children ?? []) {
      if (child === tile.tileId || !ids.has(child)) {
        throw new TypeError(`Invalid child at ${path}[${index}].children.`);
      }
    }
  }
  return inputs;
}

export async function loadData(data, readAsset, signal) {
  const manifest = data.manifest ?? data;
  // Drop the URL so only the host can access it when the viewer requests a tile.
  const tiles = manifest.tiles.map(({ url, ...tile }) => ({
    ...tile,
    async readGLB(requestSignal) {
      const lifetime = signal && requestSignal
        ? AbortSignal.any([signal, requestSignal])
        : signal ?? requestSignal;
      const bytes = await readAsset(url, lifetime);
      return validateGLB(bytes);
    },
  }));
  return { tiles };
}

export class Renderer {
  constructor({ scene }) {
    this.scene = scene;
    this.tiles = new Map();
  }

  /** Supply one parsed glTF per tile. A null glTF removes just that tile. */
  update({ tileId, gltf }) {
    if (!this.scene) {
      return;
    }

    const tile = this.tiles.get(tileId);
    if (gltf == null) {
      tile?.destroy();
      this.tiles.delete(tileId);
      return;
    }

    const model = tile ?? new GLTFRenderer({ scene: this.scene });
    model.update({ gltf });
    model.modelRoot.userData.tileId = tileId;
    this.tiles.set(tileId, model);
  }

  destroy() {
    for (const tile of this.tiles.values()) {
      tile.destroy();
    }
    this.tiles.clear();
    this.scene = null;
  }
}

export class Component extends WebGLPlotBase {
  static componentType = type;

  constructor(options = {}) {
    options.layout = options.layout || {};
    options.layout.margin = options.layout.margin || { top: 5, right: 5, bottom: 5, left: 5 };
    options.layout.highlightItems ??= true;
    options.layout.cameraSync = options.layout.cameraSync ?? false;
    super(options);
    this.tileManager = null;
    this.manifestVersion = 0;
    this.cameraDimConfig = this.layout.setCameraFromDimensions || null;
    this.firstCenter = true;
    this.initialTarget = null;
  }

  initBindings() {
    super.initBindings();
    this.initCameraDimensionBindings();
  }

  onControlsChange() {
    this.tileManager?.tick();
  }

  updateContent() {
    if (this.removed) {
      return;
    }

    if (!this.data) {
      this.tileManager?.dispose();
      this.tileManager = null;
      return;
    }

    if (!this.tileManager || this.tileManager.tileRenderer.scene !== this.scene) {
      this.tileManager?.dispose();
      this.tileManager = new TileManager({
        tileRenderer: new Renderer({ scene: this.scene }),
        onSceneChanged: () => this.requestRender(),
      });
    }

    this.tileManager.camera = this.camera;
    this.tileManager.renderer = this.renderer ?? this.contextServices.renderer;
    this.tileManager.setOptions(this.layout.tileOptions);

    const manifest = this.data.manifest ?? this.data;
    if (this.newData || this.tileManager.manifest !== manifest) {
      const version = ++this.manifestVersion;
      const manifestUrl = this.fetchData?.url || this.requestState?.lastUrl || null;
      const documentUrl = this.ownerDocument?.baseURI ?? globalThis.window?.location.href;
      this.tileManager.loadManifest(manifest, version, manifestUrl, documentUrl);

      // A new timestep can have different bounds. Keep the user's view once
      // the first manifest with usable bounds has established the camera.
      if (this.firstCenter) {
        this.recenterCamera(manifest);
      }
      this.newData = false;
    }

    this.tileManager.tick();
  }

  initCameraDimensionBindings() {
    const config = this.cameraDimConfig;
    if (!config) {
      return;
    }

    const names = [config.zoom, config.fov];
    for (const block of [config.position, config.target, config.up]) {
      if (block) {
        names.push(...Object.values(block));
      }
    }

    this.bindDimensions({
      role: "camera",
      names: names.filter((name) => typeof name === "string"),
      onChange: this.applyCameraDimensions,
    });
    this.applyCameraDimensions();
  }

  applyCameraDimensions() {
    if (!this.camera || !this.cameraDimConfig) {
      return;
    }

    const config = this.cameraDimConfig;
    const dimensions = this.contextState?.dimensions || [];
    const readDimension = (name) => {
      const dimension = dimensions.find((entry) => entry.name === name);
      return dimension ? dimension.state.value : undefined;
    };

    // Angles are in radians. A missing radius preserves the distance from the rotation axis.
    const applyCoordinates = (block, vector) => {
      if (!block) {
        return;
      }

      if ("thetaZ" in block) {
        const r = readDimension(block.r);
        const theta = readDimension(block.thetaZ);
        const radius = Number.isFinite(r) ? r : Math.hypot(vector.x, vector.y);
        if (Number.isFinite(radius) && Number.isFinite(theta)) {
          vector.x = Math.cos(theta) * radius;
          vector.y = Math.sin(theta) * radius;
        }
        const z = readDimension(block.z);
        if (Number.isFinite(z)) {
          vector.z = z;
        }
      } else if ("thetaX" in block) {
        const r = readDimension(block.r);
        const theta = readDimension(block.thetaX);
        const radius = Number.isFinite(r) ? r : Math.hypot(vector.y, vector.z);
        if (Number.isFinite(radius) && Number.isFinite(theta)) {
          vector.y = Math.cos(theta) * radius;
          vector.z = Math.sin(theta) * radius;
        }
        const x = readDimension(block.x);
        if (Number.isFinite(x)) {
          vector.x = x;
        }
      } else {
        const x = readDimension(block.x);
        const y = readDimension(block.y);
        const z = readDimension(block.z);
        if (Number.isFinite(x)) {
          vector.x = x;
        }
        if (Number.isFinite(y)) {
          vector.y = y;
        }
        if (Number.isFinite(z)) {
          vector.z = z;
        }
      }
    };

    const position = this.camera.position.clone();
    const target = (this.controls?.target ?? this.initialTarget)?.clone() ?? null;
    applyCoordinates(config.position, position);
    applyCoordinates(config.target, target || position);

    // Without a separate target binding, rotate the target to the camera's angle.
    if (!config.target && config.position?.thetaX && target) {
      const radius = Math.hypot(target.y, target.z);
      const theta = readDimension(config.position.thetaX);
      if (Number.isFinite(radius) && Number.isFinite(theta)) {
        target.y = Math.cos(theta) * radius;
        target.z = Math.sin(theta) * radius;
      }
    } else if (!config.target && config.position?.thetaZ && target) {
      const radius = Math.hypot(target.x, target.y);
      const theta = readDimension(config.position.thetaZ);
      if (Number.isFinite(radius) && Number.isFinite(theta)) {
        target.x = Math.cos(theta) * radius;
        target.y = Math.sin(theta) * radius;
      }
    }

    if (config.up) {
      const x = readDimension(config.up.x);
      const y = readDimension(config.up.y);
      const z = readDimension(config.up.z);
      if (Number.isFinite(x)) {
        this.camera.up.x = x;
      }
      if (Number.isFinite(y)) {
        this.camera.up.y = y;
      }
      if (Number.isFinite(z)) {
        this.camera.up.z = z;
      }
    } else if (target) {
      const thetaX = config.position?.thetaX;
      const thetaZ = config.position?.thetaZ;
      const viewDirection = target.clone().sub(position).normalize();
      const up = new THREE.Vector3();
      if (thetaX && Number.isFinite(readDimension(thetaX))) {
        up.set(1, 0, 0).cross(viewDirection);
      } else if (thetaZ && Number.isFinite(readDimension(thetaZ))) {
        up.set(0, 0, 1).cross(viewDirection);
      }

      // With unit vectors this is the squared sine of the angle between them.
      // Fall back to world Y for a missing angle or a nearly axial view.
      if (up.lengthSq() > 1e-9) {
        this.camera.up.copy(up.normalize());
      } else {
        this.camera.up.set(0, 1, 0);
      }
    }

    this.camera.position.copy(position);
    if (target && this.controls) {
      this.controls.target.copy(target);
    }
    if (typeof config.zoom === "string") {
      const zoom = readDimension(config.zoom);
      if (Number.isFinite(zoom)) {
        this.camera.zoom = zoom;
      }
    }
    if (typeof config.fov === "string") {
      const fovDegrees = readDimension(config.fov);
      if (Number.isFinite(fovDegrees)) {
        this.camera.fov = fovDegrees;
      }
    }
    this.camera.updateProjectionMatrix();

    // Projection-only changes do not emit an OrbitControls change event.
    // When update() returns true the listener has already done both jobs.
    if (!this.controls?.update()) {
      this.onControlsChange();
      this.requestRender();
    }
  }

  recenterCamera(manifest) {
    if (!this.firstCenter || !this.camera) {
      return;
    }
    if (!Array.isArray(manifest?.tiles) || !manifest.tiles.length) {
      return;
    }
    if (this.layout.cameraSync && this.plotGroupState?.sharedCamera?.position) {
      return;
    }

    const roots = manifest.tiles.filter((tile) => tile.parent == null && tile.aabbWorld);
    const candidates = roots.length ? roots : manifest.tiles;
    const worldBounds = new THREE.Box3();
    candidates.forEach((tile) => {
      const min = tile.aabbWorld?.[0];
      const max = tile.aabbWorld?.[1];
      if (!Array.isArray(min) || !Array.isArray(max) || min.length !== 3 || max.length !== 3) {
        return;
      }
      worldBounds.expandByPoint(new THREE.Vector3().fromArray(min));
      worldBounds.expandByPoint(new THREE.Vector3().fromArray(max));
    });
    if (!isFinite(worldBounds.min.x) || !isFinite(worldBounds.max.x)) {
      return;
    }

    // Half the box diagonal gives the radius of its enclosing sphere in world units.
    const center = worldBounds.getCenter(new THREE.Vector3());
    const size = worldBounds.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() * 0.5, 0.5);
    const distance = Math.max(radius * 2.5, 1.0);
    const direction = new THREE.Vector3(0, 0, 1);
    const position = center.clone().add(direction.multiplyScalar(distance));

    // The initial fit also applies to dimension-controlled cameras. Later
    // dimension changes can move the target without changing this reference.
    this.initialTarget = center.clone();
    this.camera.position.copy(position);
    this.camera.lookAt(center);
    this.controls?.target.copy(center);
    this.controls?.update();
    this.firstCenter = false;
  }

  remove() {
    this.tileManager?.dispose();
    this.tileManager = null;
    super.remove();
  }
}

function deduceTileBaseUrl(manifestUrl, manifest, documentUrl) {
  if (!manifestUrl) {
    return null;
  }

  try {
    const absoluteManifestUrl = new URL(manifestUrl, documentUrl);
    if (manifest && typeof manifest.tilesBasePath === "string" && manifest.tilesBasePath.length) {
      return new URL(manifest.tilesBasePath, absoluteManifestUrl).href;
    }
    // The default layout has parallel manifest/ and tiles/ trees.
    const manifestDirectory = new URL("./", absoluteManifestUrl);
    const pathParts = manifestDirectory.pathname.split("/").filter(Boolean);
    const manifestIndex = pathParts.indexOf("manifest");
    if (manifestIndex !== -1) {
      const tilePathParts = [...pathParts];
      tilePathParts[manifestIndex] = "tiles";
      const path = `/${tilePathParts.join("/")}/`;
      return new URL(path, absoluteManifestUrl).href;
    }
    return manifestDirectory.href;
  } catch (err) {
    console.warn("Failed to deduce tile base URL", manifestUrl, err);
    return null;
  }
}

function resolveTileUrl(rawUrl, tileBaseUrl, documentUrl) {
  if (!rawUrl) {
    return null;
  }
  if (/^https?:\/\//i.test(rawUrl)) {
    return rawUrl;
  }
  if (rawUrl.startsWith("//") && documentUrl) {
    return new URL(rawUrl, documentUrl).href;
  }
  if (rawUrl.startsWith("/")) {
    return rawUrl;
  }
  if (!tileBaseUrl) {
    return rawUrl;
  }

  try {
    return new URL(rawUrl, tileBaseUrl).href;
  } catch (err) {
    console.warn("Failed to resolve tile URL", rawUrl, tileBaseUrl, err);
    return rawUrl;
  }
}

class TileManager {
  constructor({ tileRenderer, onSceneChanged }) {
    this.tileRenderer = tileRenderer;
    this.onSceneChanged = onSceneChanged;
    this.loader = new GLTFLoader();

    // byId holds every manifest entry. tiles holds only objects added to the scene.
    this.manifest = null;
    this.version = 0;
    this.tiles = tileRenderer.tiles;
    this.byId = new Map();
    this.rootTileIds = new Set();

    this.queue = [];
    this.inflight = 0;
    this.requestPriority = new Map();
    this.frustum = new THREE.Frustum();
    this.projScreenMatrix = new THREE.Matrix4();
    this._queueSeq = 0;
    this.levelGeMedian = new Map();

    this.options = {
      sseRefine: 25,
      sseCoarsen: 12.5,
      maxConcurrent: 4,
      maxActiveTiles: 400,
      wireframe: false,
      showBoundingBoxes: false,
    };
    this._tickLock = false;
    this._tickPending = false;
  }

  setOptions(options = {}) {
    this.options = {
      ...this.options,
      ...options,
    };
    if (this.options.sseCoarsen === undefined) {
      this.options.sseCoarsen = this.options.sseRefine * 0.5;
    }
  }

  dispose() {
    this.version++;
    this._resetTiles();
    this.tileRenderer.destroy();
    this.manifest = null;
    this.camera = null;
    this.renderer = null;
    this.onSceneChanged = null;
  }

  loadManifest(manifest, version, manifestUrl, documentUrl) {
    if (!Array.isArray(manifest?.tiles)) {
      throw new Error("TileManager: manifest missing tiles array");
    }

    // Late results from the previous manifest must not enter the new scene or load count.
    this.version = version;
    this._resetTiles();
    this.reads = new AbortController();
    this.manifest = manifest;
    this.documentUrl = documentUrl;
    this.tileBaseUrl = deduceTileBaseUrl(manifestUrl, manifest, documentUrl);

    manifest.tiles.forEach((tile) => {
      this.byId.set(tile.tileId, tile);
      if (tile.parent == null || tile.z === 0) {
        this.rootTileIds.add(tile.tileId);
      }
    });
    if (this.rootTileIds.size === 0 && manifest.tiles.length) {
      this.rootTileIds.add(manifest.tiles[0].tileId);
    }
    this._computeLevelGeStats();
  }

  tick() {
    if (!this.manifest) {
      return;
    }

    // A camera change during a batch requests one fresh selection when that batch settles.
    if (this._tickLock) {
      this._tickPending = true;
      return;
    }
    this._tickLock = true;
    this._runTickLoop();
  }

  async _runTickLoop() {
    const version = this.version;
    try {
      do {
        this._tickPending = false;
        await this._tickOnce();
      } while (version === this.version && this._tickPending);
    } catch (err) {
      if (version === this.version) {
        console.error("TileManager tick error", err);
      }
    } finally {
      if (version === this.version) {
        this._tickLock = false;
      }
    }
  }

  async _tickOnce() {
    if (!this.tileRenderer.scene || !this.camera || !this.renderer) {
      return;
    }

    this._updateFrustum();
    const selectedIds = this._selectTiles();
    this._syncTiles(selectedIds);
    await this._processQueue();
  }

  _updateFrustum() {
    this.camera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);
  }

  _selectTiles() {
    const selectedIds = new Set();
    const stack = [];
    const visited = new Set();
    if (this.rootTileIds.size) {
      this.rootTileIds.forEach((id) => stack.push(id));
    }

    // Visit each tile once, even if several parents refer to the same child.
    while (stack.length) {
      const tileId = stack.pop();
      if (visited.has(tileId)) {
        continue;
      }
      visited.add(tileId);

      const tile = this.byId.get(tileId);
      if (!tile || !this._visible(tile)) {
        continue;
      }

      const screenError = this._sse(tile);
      this.requestPriority.set(tileId, screenError);
      const hasChildren = Array.isArray(tile.children) && tile.children.length > 0;
      const refine = hasChildren && screenError > this.options.sseRefine;
      // Only the refinement threshold currently affects selection.
      const coarsen = screenError < this.options.sseCoarsen;

      // The refinement decision uses the children loaded at the start of this selection.
      if (refine) {
        tile.children.forEach((childId) => stack.push(childId));
        if (!this._allChildrenLoaded(tile)) {
          selectedIds.add(tileId);
        }
      } else {
        selectedIds.add(tileId);
      }
    }

    // Keep the largest errors first. Equal priorities retain traversal order.
    if (selectedIds.size > this.options.maxActiveTiles) {
      const rankedIds = Array.from(selectedIds).sort((a, b) => {
        const priorityB = this.requestPriority.get(b) || 0;
        const priorityA = this.requestPriority.get(a) || 0;
        return priorityB - priorityA;
      });
      selectedIds.clear();
      const retainedIds = rankedIds.slice(0, this.options.maxActiveTiles);
      retainedIds.forEach((id) => selectedIds.add(id));
    }

    if (selectedIds.size === 0 && this.rootTileIds.size) {
      this.rootTileIds.forEach((id) => selectedIds.add(id));
    }
    return selectedIds;
  }

  _syncTiles(selectedIds) {
    this.queue = this.queue.filter((entry) => selectedIds.has(entry.id));

    const toRemove = [];
    this.tiles.forEach((tile, tileId) => {
      if (!selectedIds.has(tileId)) {
        toRemove.push(tileId);
      }
    });
    toRemove.forEach((tileId) => this._unloadTile(tileId));

    selectedIds.forEach((tileId) => {
      if (!this.tiles.has(tileId)) {
        this._enqueue(tileId);
      }
    });
  }

  async _processQueue() {
    // Drain this selection once. Failed tiles can retry on the next camera or plot update.
    const version = this.version;
    while (version === this.version && this.queue.length && !this._tickPending) {
      const batch = [];
      while (this.queue.length && this.inflight < this.options.maxConcurrent) {
        const activeCount = this.tiles.size + this.inflight;
        if (activeCount >= this.options.maxActiveTiles) {
          break;
        }
        const next = this.queue.shift();
        batch.push(this._loadTile(next.id));
      }

      if (!batch.length) {
        return;
      }
      await Promise.all(batch);
    }
  }

  _enqueue(tileId) {
    if (this.queue.find((entry) => entry.id === tileId)) {
      return;
    }

    const priority = this.requestPriority.get(tileId) || 0;
    this.queue.push({ id: tileId, priority, seq: this._queueSeq++ });

    // Load earlier requests first when the errors match.
    this.queue.sort((a, b) => {
      if (b.priority !== a.priority) {
        return b.priority - a.priority;
      }
      return a.seq - b.seq;
    });
  }

  async _loadTile(tileId) {
    const meta = this.byId.get(tileId);
    if (!meta || (!meta.url && !meta.readGLB)) {
      return;
    }

    const versionAtStart = this.version;
    this.inflight++;
    try {
      let gltf;
      if (meta.readGLB) {
        const bytes = await meta.readGLB(this.reads.signal);
        gltf = await parseGLB(bytes);
      } else {
        const tileUrl = resolveTileUrl(meta.url, this.tileBaseUrl, this.documentUrl);
        gltf = await this.loader.loadAsync(tileUrl);
      }
      if (versionAtStart !== this.version) {
        disposeGLTF(gltf);
        return;
      }

      this.tileRenderer.update({ tileId, gltf });
      this.onSceneChanged?.();
    } catch (err) {
      if (versionAtStart === this.version) {
        console.error(`Failed to load tile ${tileId}`, err);
      }
    } finally {
      if (versionAtStart === this.version) {
        this.inflight--;
      }
    }
  }

  _unloadTile(tileId) {
    if (!this.tiles.has(tileId)) {
      return;
    }

    this.tileRenderer.update({ tileId, gltf: null });
    this.requestPriority.delete(tileId);
    this.onSceneChanged?.();
  }

  _visible(meta) {
    // A tile without world bounds cannot be culled against the camera frustum.
    if (!meta?.aabbWorld) {
      return true;
    }
    const min = new THREE.Vector3(...meta.aabbWorld[0]);
    const max = new THREE.Vector3(...meta.aabbWorld[1]);
    const box = new THREE.Box3(min, max);
    return this.frustum.intersectsBox(box);
  }

  _allChildrenLoaded(meta) {
    if (!Array.isArray(meta.children) || meta.children.length === 0) {
      return true;
    }
    return meta.children.every((id) => this.tiles.has(id));
  }

  _computeLevelGeStats() {
    const errorsByLevel = new Map();
    for (const tile of this.manifest?.tiles || []) {
      const geometricError = tile?.geometricError;
      if (typeof geometricError !== "number" || geometricError <= 0) {
        continue;
      }
      if (!errorsByLevel.has(tile.z)) {
        errorsByLevel.set(tile.z, []);
      }
      errorsByLevel.get(tile.z).push(geometricError);
    }

    this.levelGeMedian.clear();
    for (const [level, errors] of errorsByLevel) {
      const sorted = errors.slice().sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 !== 0
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
      this.levelGeMedian.set(level, median);
    }
  }

  /**
   * Estimate screen-space error for refinement and request priority.
   * Without bounds or a view, the manifest error supplies the unprojected estimate.
   */
  _sse(meta) {
    const min = meta.aabbWorld?.[0];
    const max = meta.aabbWorld?.[1];
    let error = meta.geometricError || 0;
    if (min && max && this.camera && this.renderer) {
      const center = new THREE.Vector3().fromArray(min)
        .add(new THREE.Vector3().fromArray(max))
        .multiplyScalar(0.5);

      // Keep the denominator positive at the tile centre. Distance and error use world units.
      const distance = center.distanceTo(this.camera.position) + 1e-6;
      const worldError = meta.geometricError || 0.01;
      const canvasHeightCss = this.renderer.domElement?.clientHeight || 1;
      const fovRadians = this.camera.fov * Math.PI / 180;
      error = (worldError / (distance * Math.tan(fovRadians / 2))) * canvasHeightCss;
    }

    // Normalise tiles at the same depth against the median geometric error for that level.
    const medianError = this.levelGeMedian.get(meta.z);
    const tileError = meta.geometricError;
    if (medianError && typeof tileError === "number" && tileError > 0) {
      return error * (medianError / Math.max(tileError, 1e-9));
    }
    return error;
  }

  _resetTiles() {
    this.reads?.abort();
    this._tickLock = false;
    this._tickPending = false;
    for (const tileId of this.tiles.keys()) {
      this.tileRenderer.update({ tileId, gltf: null });
    }
    this.byId.clear();
    this.rootTileIds.clear();
    this.queue = [];
    this.inflight = 0;
    this.requestPriority.clear();
    this._queueSeq = 0;
  }
}
