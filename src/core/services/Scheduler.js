// Coalesce redraws and deferred work on the board's animation frame.
//
// Scheduler runs the latest job for each key. WebGLRenderEvent isolates the
// plots sharing a render pass, including draws requested directly by a board.

import { Observable } from "board-box";

function runFrameTask(description, callback) {
  const report = (error) => console.error(description, error);
  try {
    // Dispatch stays synchronous even when a callback starts asynchronous work.
    const result = callback();
    if (result?.then) {
      Promise.resolve(result).catch(report);
    }
  } catch (error) {
    report(error);
  }
}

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
    this._state = value;
    // A flagged Observable signals a redraw without arguments and resets after delivery.
    const pulse = this.flag && value;
    const args = pulse ? [] : [value];

    // The board's first listener sorts this array in place for the current draw.
    // Unsubscribing during a draw replaces the array and can remove a later plot.
    const observers = this.observers;
    observers.forEach((entry) => {
      if (observers !== this.observers && !this.observers.includes(entry)) {
        return;
      }
      const source = entry.data?.boxId ?? `observer ${entry.id}`;
      runFrameTask(`WebGL render failed for ${source}`, () => entry.observer(...args));
    });
    if (pulse) {
      this._state = false;
    }
  }
}

export class Scheduler {
  constructor(renderEvent) {
    this.renderEvent = renderEvent || null;
    this.dirty = false;
    this.stopped = false;
    this.jobs = new Map();
    this._loop = this._loop.bind(this);
    this.window = globalThis;
    this._frame = this.window.requestAnimationFrame(this._loop);
  }

  setWindow(win) {
    if (win && win !== this.window && !this.stopped) {
      this.window.cancelAnimationFrame(this._frame);
      this.window = win;
      this._frame = win.requestAnimationFrame(this._loop);
    }
  }

  markDirty() {
    if (!this.stopped) {
      this.dirty = true;
    }
  }

  // A sibling board may already have started this frame's shared draw.
  takeRedraw() {
    const requested = this.dirty;
    this.dirty = false;
    return requested;
  }

  scheduleJob(key, job) {
    if (this.stopped || !key || !job) {
      return;
    }
    this.jobs.set(key, job);
  }

  cancelJob(key) {
    this.jobs.delete(key);
  }

  stop() {
    this.stopped = true;
    if (this._frame !== null) {
      this.window.cancelAnimationFrame(this._frame);
      this._frame = null;
    }
    this.dirty = false;
    this.jobs.clear();
    this.renderEvent = null;
  }

  _loop() {
    this._frame = null;
    if (this.stopped) {
      return;
    }

    try {
      if (this.renderEvent && this.takeRedraw()) {
        runFrameTask("Board render failed", () => {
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
        runFrameTask(`Scheduled job failed for ${String(key)}`, job);
      }
    } finally {
      if (!this.stopped) {
        this._frame = this.window.requestAnimationFrame(this._loop);
      }
    }
  }
}
