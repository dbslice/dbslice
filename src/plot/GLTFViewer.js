// Display one glTF model on a standalone or shared WebGL canvas.
//
// Renderer owns a parsed model in a supplied scene. Component accepts a URL
// or validated GLB bytes and keeps the previous model until its replacement is ready.

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { validateGLB } from "../filters/validateGLB.js";
import { Source } from "../core/model/Source.js";
import { commonLayout, emptyState, margin, modelData, nonblank } from "./plotSchema.js";
import { WebGLPlotBase } from "./WebGLPlotBase.js";

export const type = "GLTFViewer";
export const title = "3D model viewer";
export const sourceType = "gltf";
export const surface = "webgl";
export { modelTemplate as templateSchema } from "./plotSchema.js";

const vector = {
  type: "array",
  minItems: 3,
  maxItems: 3,
  items: { type: "number" },
};
export const schema = {
  data: modelData,
  layout: {
    type: "object",
    additionalProperties: false,
    properties: {
      ...commonLayout,
      margin: { ...margin, required: ["top", "right", "bottom", "left"] },
      cameraDirection: vector,
      cameraUp: vector,
      cameraSync: { type: "boolean" },
      filterId: nonblank,
    },
  },
  state: emptyState,
};

export function prepareInputs(inputs, resources) {
  const { layout = {} } = inputs;
  const { cameraDirection = [0, 0, 1], cameraUp = [0, 1, 0] } = layout;
  for (const [name, axis] of Object.entries({ cameraDirection, cameraUp })) {
    const lengthSquared = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2;
    if (!Number.isFinite(lengthSquared) || lengthSquared === 0) {
      throw new TypeError(`Expected a nonzero vector of finite length at layout.${name}.`);
    }
  }

  const [x, y, z] = cameraDirection;
  const [u, v, w] = cameraUp;
  if (Math.hypot(y * w - z * v, z * u - x * w, x * v - y * u) === 0) {
    throw new TypeError("The camera direction and up vector must not be parallel.");
  }
  if (resources && inputs.data.sourceId) {
    return { ...inputs, source: Source.resolve(inputs.data, resources, sourceType, loadData) };
  }
  return inputs;
}

export async function loadData(data, readAsset, signal) {
  const bytes = await readAsset(data.url, signal);
  return { glb: validateGLB(bytes) };
}

/** Parse a validated, self-contained GLB without permitting secondary requests. */
export function parseGLB(buffer) {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(() => {
    throw new Error("External resources are unavailable in a self-contained GLB.");
  });
  return new GLTFLoader(manager).parseAsync(buffer, "");
}

export class Renderer {
  constructor({ scene }) {
    this.scene = scene;
    this.modelRoot = null;
    this.scenes = null;
    this.importedMaterials = new Set();
  }

  /** Pass a fresh loader result for each view, or null to clear the model. */
  update({ gltf }) {
    if (!this.scene) {
      return;
    }

    if (gltf && !gltf.scene) {
      disposeGLTF(gltf);
      throw new Error("The glTF model has no default scene.");
    }
    if (gltf?.scene === this.modelRoot) {
      return;
    }
    if (this.modelRoot) {
      this.scene.remove(this.modelRoot);
      disposeGLTF({ scene: this.modelRoot, scenes: this.scenes }, this.importedMaterials);
      this.importedMaterials.clear();
      this.modelRoot = null;
      this.scenes = null;
    }
    if (!gltf) {
      return;
    }

    this.modelRoot = gltf.scene;
    this.scenes = gltf.scenes;
    this.modelRoot.traverse(node => shadeMesh(node, this.importedMaterials));
    this.scene.add(this.modelRoot);
  }

  destroy() {
    this.update({ gltf: null });
    this.scene = null;
  }
}

// Apply Phong shading to whole models and tiles. Keep the original materials
// until disposal because primitives and scenes can share materials and maps.
function shadeMesh(node, importedMaterials) {
  if (!node.isMesh || !node.material) {
    return;
  }

  const multiple = Array.isArray(node.material);
  const materials = multiple ? node.material : [node.material];
  const shaded = materials.map(material => {
    if (!material) {
      return material;
    }
    importedMaterials.add(material);
    const baseColor = material.color?.clone() ?? new THREE.Color(0.8, 0.8, 0.8);
    const specular = baseColor.clone().lerp(new THREE.Color(1, 1, 1), 0.5);
    return new THREE.MeshPhongMaterial({
      color: baseColor,
      map: material.map ?? null,
      vertexColors: !!material.vertexColors,
      side: THREE.DoubleSide,
      shininess: 60,
      specular,
    });
  });
  node.material = multiple ? shaded : shaded[0];

  const geometry = node.geometry;
  if (geometry && !geometry.attributes?.normal) {
    geometry.computeVertexNormals?.();
  }
}

/** Release each owned resource once, including unused scenes and shared image data. */
export function disposeGLTF(gltf, importedMaterials = []) {
  const roots = new Set([gltf.scene, ...(gltf.scenes ?? [])]);
  const geometries = new Set();
  const materials = new Set(importedMaterials);
  const textures = new Set();
  const images = new Set();
  const skeletons = new Set();
  for (const root of roots) {
    root?.traverse(node => {
      if (node.geometry) {
        geometries.add(node.geometry);
      }
      if (node.skeleton) {
        skeletons.add(node.skeleton);
      }
      if (node.isInstancedMesh) {
        node.dispose();
      }
      if (Array.isArray(node.material)) {
        node.material.forEach(material => materials.add(material));
      } else if (node.material) {
        materials.add(node.material);
      }
    });
  }

  for (const material of materials) {
    if (!material) {
      continue;
    }
    for (const value of Object.values(material)) {
      if (value?.isTexture) {
        textures.add(value);
      }
    }
    material.dispose();
  }
  for (const texture of textures) {
    images.add(texture.source?.data);
    texture.dispose();
  }
  images.forEach(image => image?.close?.());
  geometries.forEach(geometry => geometry.dispose());
  skeletons.forEach(skeleton => skeleton.dispose());
}

/** Look at the model centre from the given direction, keeping the host's up vector. */
export function frameGLTF(camera, controls, modelRoot, direction = [0, 0, 1]) {
  if (!camera?.isPerspectiveCamera || !modelRoot) {
    return;
  }

  const box = new THREE.Box3().setFromObject(modelRoot);
  if (box.isEmpty()) {
    return;
  }
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const axis = new THREE.Vector3().fromArray(direction ?? [0, 0, 1]);
  if (!Number.isFinite(axis.lengthSq()) || axis.lengthSq() === 0) {
    axis.set(0, 0, 1);
  }
  axis.normalize();
  camera.position.copy(center).add(axis);
  camera.lookAt(center);

  // Keep the board's original framing for an ordinary front view. For oblique
  // views and narrow panels, also fit the closest face of the camera-space box.
  const longestSide = Math.max(size.x, size.y, size.z, 1e-6);
  const tanHalfFov = Math.tan(Math.PI * camera.getEffectiveFOV() / 360);
  const originalDistance = 1.5 * longestSide / (2 * tanHalfFov);
  const inverse = camera.quaternion.clone().invert();
  const rotation = new THREE.Matrix4().makeRotationFromQuaternion(inverse);
  box.translate(center.clone().negate()).applyMatrix4(rotation);
  const halfHeight = Math.max(box.max.y, box.max.x / camera.aspect);
  const distance = Math.max(
    originalDistance,
    box.max.z + halfHeight / tanHalfFov,
    box.max.z + 2 * camera.near,
  );

  camera.position.copy(center).addScaledVector(axis, distance);
  camera.updateProjectionMatrix();
  controls?.target.copy(center);
  controls?.update();
  camera.updateMatrixWorld();
}

export class Component extends WebGLPlotBase {
  static componentType = type;

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 20, bottom: 30, left: 40 };
    options.layout.cameraSync ??= true;
    options.layout.highlightItems ??= false;
    super(options);

    this.loader = new GLTFLoader();
    this.modelRenderer = null;
    this._lastSource = null;
    this._pendingModel = null;
    this._autoFit = false;
  }

  get modelRoot() {
    return this.modelRenderer?.modelRoot ?? null;
  }

  get modelSource() {
    return this.data?.glb ?? this.data?.url;
  }

  getCameraSpec() {
    return {
      ...super.getCameraSpec(),
      fov: 45,
      far: 1e7,
      position: [0, 0, 5],
      up: this.layout.cameraUp,
    };
  }

  onControlsChange() {
    // Keep a user-selected or synchronised view across resizes and model changes.
    this._autoFit = false;
  }

  resizeCamera() {
    const aspect = this.camera?.aspect;
    super.resizeCamera();
    if (this._autoFit && aspect !== this.camera?.aspect) {
      this.fitCamera();
    }
  }

  fitCamera() {
    frameGLTF(this.camera, this.controls, this.modelRoot, this.layout.cameraDirection);
    // Framing can fire a controls change. Resume fitting after that event.
    this._autoFit = true;
  }

  resetView() {
    if (!this.modelRoot) {
      return;
    }
    this.fitCamera();
    this.requestRender();
  }

  requestDataUpdate() {
    // A parse can outlive its file read. Retire it as soon as a replacement
    // is requested, even while the previous bytes are still in this.data.
    this._pendingModel = null;
    super.requestDataUpdate();
  }

  async updateContent() {
    if (this.removed) {
      return;
    }

    const source = this.modelSource;
    // Invalidate any other load even when returning to the model already on screen.
    if (this._pendingModel?.source !== source) {
      this._pendingModel = null;
    }
    if (!source) {
      this.modelRenderer?.update({ gltf: null });
      this._lastSource = null;
      return;
    }

    if (source !== this._lastSource) {
      if (this._pendingModel) {
        return this._pendingModel.ready;
      }

      const request = { source };
      this._pendingModel = request;
      request.ready = this.loadModel(request);
      await request.ready;
    }
  }

  async loadModel(request) {
    // A URL can be selected again while an older request for it is still in flight.
    const { source } = request;
    const isCurrent = () => this._pendingModel === request && this.modelSource === source;
    try {
      const gltf = source instanceof ArrayBuffer
        ? await parseGLB(source)
        : await this.loader.loadAsync(source);
      if (!isCurrent()) {
        disposeGLTF(gltf);
        return;
      }

      this.modelRenderer ??= new Renderer({ scene: this.scene });
      this.modelRenderer.update({ gltf });
      const shared = this.layout.cameraSync && this.plotGroupState?.sharedCamera?.position;
      if (!shared && (!this._lastSource || this._autoFit)) {
        this.fitCamera();
      }
      this._lastSource = source;
    } catch (error) {
      if (isCurrent()) {
        throw error;
      }
    } finally {
      if (this._pendingModel === request) {
        this._pendingModel = null;
      }
    }
  }

  remove() {
    this._pendingModel = null;
    this.modelRenderer?.destroy();
    this.modelRenderer = null;
    this._lastSource = null;
    super.remove();
  }
}
