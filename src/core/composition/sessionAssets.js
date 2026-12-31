// Resolve model references through the board host's authorised reader.
//
// SessionAssets checks bytes before drawing. Tiles defer the read until
// selected. Removing a board cancels all its outstanding reads.

import { validateGLB } from "../../figures/validateGLB.js";
import { getPlotDefinition } from "../../plot/getComponentFromType.js";

export class SessionAssets {
  constructor({ readAsset, signal } = {}) {
    this.readAsset = readAsset;
    this.controller = new AbortController();
    this.signal = signal
      ? AbortSignal.any([signal, this.controller.signal])
      : this.controller.signal;
  }

  async read(url, requestSignal) {
    const signal = requestSignal
      ? AbortSignal.any([requestSignal, this.signal])
      : this.signal;
    signal.throwIfAborted();
    const bytes = await this.readAsset(url, signal);
    // The host may finish a read after the viewer has been removed.
    signal.throwIfAborted();
    return bytes;
  }

  async resolve({ type, data }, requestSignal) {
    this.signal.throwIfAborted();
    if (typeof this.readAsset !== "function") {
      throw new TypeError(`A host readAsset function is required for ${type}.`);
    }
    if (type === "GLTFViewer") {
      const glb = validateGLB(await this.read(data.url, requestSignal));
      return { glb };
    }
    if (type === "TriMesh3D") {
      const buffer = await this.read(data.url, requestSignal);
      getPlotDefinition(type).readTM3(buffer);
      return buffer;
    }
    if (type === "ExtractTilesViewer") {
      const manifest = data.manifest ?? data;
      // Leave no URL for the Three.js loader to follow. The host authorises
      // each path and the loader receives only a self-contained model.
      const tiles = manifest.tiles.map(({ url, ...tile }) => ({
        ...tile,
        readGLB: async signal => validateGLB(await this.read(url, signal)),
      }));
      return { tiles };
    }
    throw new TypeError(`Unsupported asset type "${type}".`);
  }

  dispose() {
    this.controller.abort();
  }
}
