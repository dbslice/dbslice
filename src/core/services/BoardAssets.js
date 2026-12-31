// Keep host access and cancellation together for the lifetime of a board.
// A generated viewer can cancel its own read without affecting its siblings.

export class BoardAssets {
  constructor({ readAsset, signal } = {}) {
    this.controller = new AbortController();
    this.signal = signal
      ? AbortSignal.any([signal, this.controller.signal])
      : this.controller.signal;
    if (typeof readAsset === "function") {
      this.read = async (url, requestSignal) => {
        const lifetime = requestSignal && requestSignal !== this.signal
          ? AbortSignal.any([requestSignal, this.signal])
          : this.signal;
        lifetime.throwIfAborted();
        const bytes = await readAsset(url, lifetime);
        // A host may finish a read after the board or viewer has gone away.
        lifetime.throwIfAborted();
        return bytes;
      };
    }
  }

  dispose() {
    this.controller.abort();
  }
}
