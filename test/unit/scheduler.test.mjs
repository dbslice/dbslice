// Drive the scheduler one frame at a time, including removal during a callback.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Scheduler } from "../../src/core/services/Scheduler.js";

function frames(t) {
  const pending = new Map();
  let next = 0;
  globalThis.requestAnimationFrame = (callback) => {
    const id = next++;
    pending.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => pending.delete(id);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  return pending;
}

test("stop cancels the frame and ignores late requests and callbacks", (t) => {
  const pending = frames(t);
  const draws = {};
  const scheduler = new Scheduler(draws);
  const callback = pending.get(0);
  scheduler.markDirty();
  scheduler.scheduleJob("before", assert.fail);
  scheduler.stop();
  scheduler.stop();
  assert.equal(pending.size, 0);

  scheduler.markDirty();
  scheduler.scheduleJob("late", assert.fail);
  callback();
  assert.equal(scheduler.dirty, false);
  assert.equal(scheduler.jobs.size, 0);
  assert.equal(pending.size, 0);
  assert.deepEqual(draws, {});
});

test("jobs can cancel a peer or stop the board during a frame", (t) => {
  const pending = frames(t);
  const draws = {};
  const scheduler = new Scheduler(draws);
  const calls = [];
  scheduler.scheduleJob("first", assert.fail);
  scheduler.scheduleJob("first", () => {
    calls.push("first");
    scheduler.cancelJob("cancelled");
    scheduler.scheduleJob("next", () => {
      calls.push("next");
      scheduler.stop();
    });
  });
  scheduler.scheduleJob("cancelled", assert.fail);
  scheduler.markDirty();
  const first = pending.get(0);
  pending.delete(0);
  first();
  assert.deepEqual(draws.state, { redraw: true });
  assert.deepEqual(calls, ["first"]);
  assert.equal(pending.size, 1);

  scheduler.scheduleJob("after removal", assert.fail);
  const second = pending.get(1);
  pending.delete(1);
  second();
  assert.deepEqual(calls, ["first", "next"]);
  assert.equal(scheduler.jobs.size, 0);
  assert.equal(pending.size, 0);
});
