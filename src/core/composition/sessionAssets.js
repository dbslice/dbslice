// Resolve asset references through the board host's authorised reader.
//
// Each definition interprets the bytes. Removing a board cancels all its
// outstanding reads, including deferred reads made by its children.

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
    const definition = getPlotDefinition(type);
    if (!definition?.loadData) {
      throw new TypeError(`Unsupported asset type "${type}".`);
    }
    return definition.loadData(data, this.read.bind(this), requestSignal);
  }

  dispose() {
    this.controller.abort();
  }
}
