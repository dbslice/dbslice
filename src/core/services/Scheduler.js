// Coalesce redraws and deferred work on the board's animation frame.
//
// Scheduler runs the latest job for each key. Plots cancel individual jobs.
// Removing the board stops the loop and discards all outstanding work.

export class Scheduler {
  constructor(renderEvent) {
    this.renderEvent = renderEvent || null;
    this.dirty = false;
    this.stopped = false;
    this.jobs = new Map();
    this._loop = this._loop.bind(this);
    this._frame = requestAnimationFrame(this._loop);
  }

  markDirty() {
    if (!this.stopped) {
      this.dirty = true;
    }
  }

  scheduleJob(key, fn) {
    if (this.stopped || !key || !fn) {
      return;
    }
    this.jobs.set(key, fn);
  }

  cancelJob(key) {
    this.jobs.delete(key);
  }

  stop() {
    this.stopped = true;
    if (this._frame !== null) {
      cancelAnimationFrame(this._frame);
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
    if (this.dirty && this.renderEvent) {
      this.dirty = false;
      this.renderEvent.state = { redraw: true };
    }

    // A job can remove a plot or the entire board during this frame.
    if (this.jobs.size) {
      for (const [key, job] of [...this.jobs]) {
        if (this.jobs.get(key) === job) {
          this.jobs.delete(key);
          job();
        }
      }
    }
    if (!this.stopped) {
      this._frame = requestAnimationFrame(this._loop);
    }
  }
}
