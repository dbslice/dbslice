// Display one glTF model in the shared WebGL canvas.
//
// GLTFViewer retains the current model until its replacement is ready.

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { WebGLPlotBase } from "./WebGLPlotBase.js";
import { shadeGltfMesh } from "./shadeGltfMesh.js";

class GLTFViewer extends WebGLPlotBase {
  static componentType = "GLTFViewer";

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 20, bottom: 30, left: 40 };
    options.layout.cameraSync ??= true;
    options.layout.highlightItems ??= false;
    super(options);

    this.loader = new GLTFLoader();
    this.modelRoot = null;
    this._lastUrl = null;
    this._pendingModel = null;
  }

  getCameraSpec() {
    return {
      ...super.getCameraSpec(),
      fov: 45,
      far: 1e7,
      position: [0, 0, 5],
    };
  }

  async updateContent() {
    if (this.removed) {
      return;
    }

    const url = this.data?.url;
    // Invalidate any other load even when returning to the model already on screen.
    if (this._pendingModel?.url !== url) {
      this._pendingModel = null;
    }
    if (!url) {
      this.clearModel();
      return;
    }

    if (url !== this._lastUrl) {
      if (this._pendingModel) {
        return this._pendingModel.ready;
      }

      const request = { url };
      this._pendingModel = request;
      request.ready = this.loadModel(url, request);
      await request.ready;
    }
  }

  async loadModel(url, request) {
    // A URL can be selected again while an older request for it is still in flight.
    const isCurrent = () => this._pendingModel === request && this.data?.url === url;
    try {
      const gltf = await this.loader.loadAsync(url);
      if (!isCurrent()) {
        this.disposeModel(gltf.scene);
        return;
      }

      this.clearModel();
      this.modelRoot = gltf.scene;
      this.applySimpleShading(this.modelRoot);
      this.scene.add(this.modelRoot);
      this.frameModel();
      this._lastUrl = url;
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

  clearModel() {
    this._lastUrl = null;
    if (!this.modelRoot) {
      return;
    }

    this.scene.remove(this.modelRoot);
    this.disposeModel(this.modelRoot);
    this.modelRoot = null;
  }

  disposeModel(root) {
    root.traverse((object) => {
      if (object.isMesh) {
        object.geometry?.dispose?.();
        if (Array.isArray(object.material)) {
          object.material.forEach((material) => material.dispose?.());
        } else {
          object.material?.dispose?.();
        }
      }
    });
  }

  frameModel() {
    if (!this.modelRoot || !this.camera?.isPerspectiveCamera) {
      return;
    }
    if (this.layout.cameraSync && this.plotGroupState?.sharedCamera?.position) {
      return;
    }

    const box = new THREE.Box3().setFromObject(this.modelRoot);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    // Estimate distance from the longest box side in world units, with a floor
    // for point-sized models. Three.js gives the full vertical field of view in degrees.
    const longestSide = Math.max(size.x, size.y, size.z, 1e-6);
    const halfFovRadians = (Math.PI * this.camera.fov) / 360;
    const distance = longestSide / (2 * Math.tan(halfFovRadians));
    const offset = 1.5 * distance;

    this.camera.position.copy(center).add(new THREE.Vector3(0, 0, offset));
    this.camera.lookAt(center);
    this.controls?.target.copy(center);
    this.controls?.update();
  }

  applySimpleShading(root) {
    if (!root) {
      return;
    }

    root.traverse(shadeGltfMesh);
  }

  remove() {
    this._pendingModel = null;
    this.clearModel();
    super.remove();
  }
}

export { GLTFViewer };
