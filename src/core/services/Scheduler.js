// Coalesce redraws and deferred work on the board's animation frame.
//
// Scheduler runs the latest job for each key. WebGLRenderEvent isolates the
// plots sharing a render pass, including draws requested directly by a board.

import { Observable } from "board-box";
import { notifyObservers, runTask } from "./notifyObservers.js";

export class WebGLRenderEvent extends Observable {
  get state() {
    return super.state;
  }

  set state(value) {
    if (this.manager?.existingRenderer) {
      this.manager.redraw(this, value);
      return;
    }
    this.draw(value);
  }

  draw(value) {
    notifyObservers(this, value, "WebGL render");
  }
}

export class Scheduler {
  constructor(renderEvent) {
    this.renderEvent = renderEvent || null;
    this.dirty = false;
    this.stopped = false;
    this.jobs = new Map();
    this.window = globalThis;
    this._frame = null;
    this._running = false;
  }

  setWindow(win) {
    if (win && win !== this.window && !this.stopped) {
      this.window = win;
      this._syncFrame();
    }
  }

  markDirty() {
    if (!this.stopped) {
      this.dirty = true;
      this._syncFrame();
    }
  }

  // A sibling board may already have started this frame's shared draw.
  takeRedraw() {
    const requested = this.dirty;
    this.dirty = false;
    this._syncFrame();
    return requested;
  }

  scheduleJob(key, job) {
    if (this.stopped || !key || !job) {
      return;
    }
    this.jobs.set(key, job);
    this._syncFrame();
  }

  cancelJob(key) {
    this.jobs.delete(key);
    this._syncFrame();
  }

  stop() {
    this.stopped = true;
    this.dirty = false;
    this.jobs.clear();
    this.renderEvent = null;
    this._syncFrame();
  }

  // Idle boards need no frame. During a pass, wait for all callbacks to
  // finish before deciding whether any work remains for the next frame.
  _syncFrame() {
    if (this._running) {
      return;
    }
    const needed = this.dirty || this.jobs.size > 0;
    const pending = this._frame;
    if (pending && (!needed || pending.window !== this.window)) {
      pending.window.cancelAnimationFrame(pending.id);
      this._frame = null;
    }
    if (needed && !this._frame) {
      const frame = { window: this.window };
      frame.id = frame.window.requestAnimationFrame(() => {
        // A cancelled callback from a different window can have the same ID.
        if (this._frame === frame) {
          this._runFrame();
        }
      });
      this._frame = frame;
    }
  }

  _runFrame() {
    this._frame = null;
    this._running = true;
    try {
      if (this.takeRedraw() && this.renderEvent) {
        runTask("Board render failed", () => {
          this.renderEvent.state = { redraw: true };
        });
      }

      if (!this.jobs.size) {
        return;
      }

      // Work queued by a job waits for the next frame. An earlier job may
      // cancel or replace one in this snapshot, so check its identity again.
      const pending = [...this.jobs];
      for (const [key, job] of pending) {
        if (this.jobs.get(key) !== job) {
          continue;
        }
        this.jobs.delete(key);
        runTask(`Scheduled job failed for ${String(key)}`, job);
      }
    } finally {
      this._running = false;
      this._syncFrame();
    }
  }
}
