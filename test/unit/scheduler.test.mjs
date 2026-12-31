// Drive the scheduler one frame at a time, including removal during a callback.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Board } from "../../src/core/Board.js";
import { Scheduler } from "../../src/core/services/Scheduler.js";
import { WebGLManager } from "../../src/core/services/WebGLManager.js";

function frames(t, win = globalThis) {
  const pending = new Map();
  let next = 0;
  win.requestAnimationFrame = (callback) => {
    const id = next++;
    pending.set(id, callback);
    return id;
  };
  win.cancelAnimationFrame = (id) => pending.delete(id);
  t.after(() => {
    delete win.requestAnimationFrame;
    delete win.cancelAnimationFrame;
  });
  return pending;
}

function runFrame(pending) {
  assert.equal(pending.size, 1);
  const [id, callback] = pending.entries().next().value;
  pending.delete(id);
  callback();
}

test("a board stays idle until work arrives and moves pending work to its registered window", (t) => {
  const pending = frames(t);
  const win = {};
  const target = frames(t, win);
  const manager = new WebGLManager({ window: win });
  const board = new Board();
  const scheduler = board.sharedState.services.scheduler;
  assert.equal(pending.size, 0);

  const calls = [];
  scheduler.scheduleJob("cut", () => calls.push("cut"));
  const stale = pending.get(0);
  manager.register(board);
  assert.equal(pending.size, 0);
  stale();
  assert.deepEqual(calls, []);
  runFrame(target);
  assert.deepEqual(calls, ["cut"]);
  assert.equal(target.size, 0);
  scheduler.setWindow(globalThis);
  assert.equal(pending.size, 0);
  manager.dispose();
  board.remove();
});

test("a shared redraw consumes only the draw request and leaves any queued jobs", (t) => {
  const pending = frames(t);
  const draws = {};
  const scheduler = new Scheduler(draws);
  scheduler.markDirty();
  scheduler.markDirty();
  assert.equal(pending.size, 1);
  assert.equal(scheduler.takeRedraw(), true);
  assert.equal(pending.size, 0);

  const calls = [];
  scheduler.scheduleJob("cut", () => calls.push("cut"));
  scheduler.markDirty();
  assert.equal(scheduler.takeRedraw(), true);
  runFrame(pending);
  assert.deepEqual(calls, ["cut"]);
  assert.deepEqual(draws, {});
  assert.equal(pending.size, 0);

  scheduler.scheduleJob("late", assert.fail);
  scheduler.cancelJob("late");
  assert.equal(pending.size, 0);
  scheduler.stop();
});

test("a redraw requested while drawing runs once on the next frame", (t) => {
  const pending = frames(t);
  let draws = 0;
  const scheduler = new Scheduler({
    set state(value) {
      if (++draws === 1) {
        scheduler.markDirty();
        scheduler.markDirty();
      }
    },
  });
  scheduler.markDirty();
  runFrame(pending);
  assert.equal(draws, 1);
  runFrame(pending);
  assert.equal(draws, 2);
  assert.equal(pending.size, 0);
  scheduler.stop();
});

test("stop cancels the frame and ignores late requests and callbacks", (t) => {
  const pending = frames(t);
  const draws = {};
  const scheduler = new Scheduler(draws);
  scheduler.markDirty();
  const callback = pending.get(0);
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

test("render and job failures leave sibling jobs and the next frame runnable", async (t) => {
  const pending = frames(t);
  const errors = t.mock.method(console, "error", () => {});
  const calls = [];
  const scheduler = new Scheduler({
    set state(value) {
      calls.push("render");
      if (calls.length === 1) {
        throw new Error("bad render");
      }
    },
  });
  scheduler.markDirty();
  scheduler.scheduleJob("cut", () => {
    calls.push("cut");
    scheduler.scheduleJob("later", () => calls.push("later"));
    throw new Error("bad cut");
  });
  scheduler.scheduleJob("load", async () => {
    throw new Error("bad load");
  });
  scheduler.scheduleJob("peer", () => calls.push("peer"));
  runFrame(pending);
  assert.deepEqual(calls, ["render", "cut", "peer"]);
  await Promise.resolve();
  assert.deepEqual(errors.mock.calls.map((call) => call.arguments[1].message), [
    "bad render", "bad cut", "bad load",
  ]);
  assert.match(errors.mock.calls[1].arguments[0], /cut/);

  scheduler.markDirty();
  runFrame(pending);
  assert.deepEqual(calls, ["render", "cut", "peer", "render", "later"]);
  scheduler.stop();
  assert.equal(pending.size, 0);
});

test("direct and scheduled WebGL passes isolate failures and follow the current box order", (t) => {
  const pending = frames(t);
  const errors = t.mock.method(console, "error", () => {});
  const board = new Board();
  board.id = "board";
  const boxes = [{ id: "a" }, { id: "b" }];
  globalThis.document = { getElementById: () => ({ querySelectorAll: () => boxes }) };
  t.after(() => {
    delete globalThis.document;
  });

  const render = board.sharedState.events.webgl.render;
  const calls = [];
  const draw = (boxId, observer) => render.subscribeWithData({ data: { boxId }, observer });
  draw("b", () => calls.push("b1"));
  const listener = () => calls.push("listener");
  render.subscribe(listener);
  draw("unmounted", () => calls.push("unmounted"));
  draw("a", () => {
    calls.push("a");
    throw new Error("bad plot");
  });
  draw("b", () => calls.push("b2"));

  board.customOnUpdateEnd();
  assert.deepEqual(calls, ["a", "listener", "unmounted", "b1", "b2"]);
  assert.equal(render.state, false);
  assert.equal(render.isSubscribed(listener), true);

  calls.length = 0;
  boxes.reverse();
  board.sharedState.services.scheduler.markDirty();
  runFrame(pending);
  assert.deepEqual(calls, ["b1", "listener", "unmounted", "b2", "a"]);
  assert.equal(render.state, false);
  assert.equal(errors.mock.callCount(), 2);
  assert.match(errors.mock.calls[0].arguments[0], /for a/);
  assert.equal(errors.mock.calls[0].arguments[1].message, "bad plot");
  board.remove();
  assert.equal(pending.size, 0);
});

test("a failing observer can remove a peer and the next observer can stop the board", (t) => {
  const pending = frames(t);
  const errors = t.mock.method(console, "error", () => {});
  const board = new Board();
  const render = board.sharedState.events.webgl.render;
  const calls = [];
  render.subscribe(() => {
    render.unsubscribeById(peer);
    throw new Error("removed peer");
  });
  const peer = render.subscribe(() => calls.push("peer"));
  render.subscribe(() => {
    calls.push("stop");
    board.remove();
  });
  render.subscribe(() => calls.push("late"));
  board.sharedState.services.scheduler.markDirty();
  runFrame(pending);
  assert.deepEqual(calls, ["stop"]);
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(render.state, false);
  assert.equal(pending.size, 0);
});
