// Display one glTF model in the shared WebGL canvas.
//
// GLTFViewer retains the current model until its replacement is ready.

import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { GLTFRenderer, disposeGLTF, frameGLTF } from "../renderers/GLTFRenderer.js";
import { WebGLPlotBase } from "./WebGLPlotBase.js";

class GLTFViewer extends WebGLPlotBase {
  static componentType = "GLTFViewer";

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 20, bottom: 30, left: 40 };
    options.layout.cameraSync ??= true;
    options.layout.highlightItems ??= false;
    super(options);

    this.loader = new GLTFLoader();
    this.modelRenderer = null;
    this._lastUrl = null;
    this._pendingModel = null;
  }

  get modelRoot() {
    return this.modelRenderer?.modelRoot ?? null;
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
      this.modelRenderer?.update({ gltf: null });
      this._lastUrl = null;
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
        disposeGLTF(gltf);
        return;
      }

      this.modelRenderer ??= new GLTFRenderer({ scene: this.scene });
      this.modelRenderer.update({ gltf });
      if (!this.layout.cameraSync || !this.plotGroupState?.sharedCamera?.position) {
        frameGLTF(this.camera, this.controls, this.modelRoot, this.layout.cameraDirection);
      }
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

  remove() {
    this._pendingModel = null;
    this.modelRenderer?.destroy();
    this.modelRenderer = null;
    this._lastUrl = null;
    super.remove();
  }
}

export { GLTFViewer };
