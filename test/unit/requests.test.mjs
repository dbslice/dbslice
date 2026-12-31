// Exercise plot updates without a DOM. Hold back responses to control their arrival order.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Plot, LineSeriesGL } from "../../build/dbslice.js";

function makePlot(PlotClass, fetchData) {
  const plot = new PlotClass({ fetchData });
  const traffic = [];
  const dimensions = [{ name: "time", state: { value: 1 } }];
  const setTrafficLight = {
    set state(value) {
      traffic.push(value);
    }
  };
  plot.boardId = "board";
  plot.sharedStateByAncestorId = {
    context: { state: { dimensions } },
    board: { events: { ui: { setTrafficLight } } }
  };
  plot.updateHeader = () => {};
  plot.updatePlotAreaSize = () => {};
  plot.setLasts = () => {};
  const displayed = [];
  const record = () => displayed.push(plot.data);
  plot.updateContent = record;
  return { plot, traffic, displayed, time: dimensions[0].state };
}

test("standalone make waits for one first update using the final inputs", async () => {
  const { plot, displayed } = makePlot(Plot);
  const first = plot.make();
  plot.data = { value: 2 };
  plot.requestUpdate();
  await Promise.all([first, plot.make(), plot.update()]);
  assert.deepEqual(displayed, [{ value: 2 }]);

  plot.data = { value: 3 };
  await plot.update();
  assert.deepEqual(displayed, [{ value: 2 }, { value: 3 }]);
});

test("removal during mount cancels the first update before it starts a request", async (t) => {
  const { plot, displayed } = makePlot(Plot, { url: "/lines" });
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ value: 1 }));
  const first = plot.make();
  plot.remove();
  await first;
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(displayed, []);
});

const source = Object.freeze({
  getUrlFromDimensions: Object.freeze({
    dimensionNames: ["time"],
    urlTemplate: "time-${indx0}.json",
  })
});

for (const PlotClass of [Plot, LineSeriesGL.Component]) {
  const name = PlotClass.componentType ?? PlotClass.name;
  test(name + " waits for a usable first result across resizes", async (t) => {
    const { plot, time, displayed } = makePlot(PlotClass, source);
    let attempts = 0;
    t.mock.method(globalThis, "fetch", async () => {
      attempts++;
      return Response.json(attempts === 1 ? { __noUpdate: true } : { value: 1 });
    });
    time.value = null;
    await plot.update();
    await plot.update();
    assert.equal(attempts, 0);
    time.value = 1;
    await plot.update();
    assert.equal(plot.lastData, null);
    assert.deepEqual(displayed, []);
    await plot.update();
    assert.deepEqual(displayed, [{ value: 1 }]);
  });

  test(name + " accepts only the latest result, including after removal", async (t) => {
    const pending = [];
    t.mock.method(globalThis, "fetch", (url, { signal }) => {
      // Simulate an operation that cannot be cancelled once it has started.
      return new Promise((resolve) => pending.push({ url, signal, resolve }));
    });

    const { plot, time, traffic, displayed } = makePlot(PlotClass, source);
    const slow = plot.update();
    await plot.update();
    assert.equal(pending.length, 1);

    time.value = 2;
    plot.fetchDataNow = true;
    const latest = plot.update();
    assert.equal(pending[0].signal.aborted, true);
    assert.equal(pending[1].url, "time-2.json");
    pending[1].resolve(Response.json({ value: 2 }));
    await latest;
    pending[0].resolve(Response.json({ value: 1 }));
    await slow;
    assert.deepEqual(displayed, [{ value: 2 }]);
    assert.equal(plot.requestState.lastUrl, "time-2.json");

    time.value = 3;
    plot.fetchDataNow = true;
    const removed = plot.update();
    plot.remove();
    assert.equal(pending[2].signal.aborted, true);
    pending[2].resolve(Response.json({ value: 3 }));
    await removed;
    assert.deepEqual(displayed, [{ value: 2 }]);
    assert.deepEqual(plot.data, { value: 2 });
    assert.equal(plot.fetchingData, false);
    assert.deepEqual(traffic, ["fetching", "fetching", "fetched", "fetched", "fetching", "fetched"]);
  });

  test(name + " retains valid data on URL reuse and retries a 404", async (t) => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url) => {
      calls.push(url);
      if (calls.length === 2) {
        return new Response(null, { status: 404 });
      }
      return Response.json({ url });
    });

    const { plot, time, displayed, traffic } = makePlot(PlotClass, source);
    await plot.update();
    const original = plot.data;
    time.value = 1.2;
    plot.fetchDataNow = true;
    await plot.update();
    assert.equal(plot.data, original);
    assert.equal(plot.lastData, original);
    assert.deepEqual(calls, ["time-1.json"]);

    time.value = 2;
    plot.fetchDataNow = true;
    await plot.update();
    assert.match(plot.fetchError.message, /404/);
    assert.equal(plot.fetchingData, false);
    assert.equal(plot.data, original);
    assert.equal(plot.lastData, original);
    assert.equal(displayed.length, 2);
    assert.equal(traffic.at(-1), "fetched");

    await plot.update();
    assert.equal(plot.fetchError, null);
    assert.equal(plot.data.url, "time-2.json");
    assert.deepEqual(calls, ["time-1.json", "time-2.json", "time-2.json"]);
    assert.deepEqual(traffic, Array(4).fill(["fetching", "fetched"]).flat());
  });
}

test("a failed scene can read the same dimension URL again", async (t) => {
  const { plot } = makePlot(LineSeriesGL.Component, source);
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  plot.updateContent = () => {
    throw new Error("invalid manifest");
  };
  await plot.update();
  assert.match(plot.fetchError.message, /invalid manifest/);
  plot.updateContent = () => {};
  await plot.update();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(plot.fetchError, null);
  assert.equal(plot.requestState.lastUrl, "time-1.json");
});

test("only the latest completed content update records geometry and requests a draw", async () => {
  const { plot } = makePlot(LineSeriesGL.Component, null);
  const stages = [];
  plot.updateHeader = () => stages.push("header");
  plot.updatePlotAreaSize = () => stages.push("size");
  plot.setLasts = () => stages.push("record");
  const scheduler = { markDirty: () => stages.push("redraw") };
  plot.sharedStateByAncestorId.board.services = { scheduler };
  const pending = [];
  plot.updateContent = () => {
    stages.push("content");
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  };

  const oldUpdate = plot.update();
  const currentUpdate = plot.update();
  const start = ["header", "size", "content"];
  assert.deepEqual(stages, [...start, ...start]);
  pending[1].resolve();
  await currentUpdate;
  pending[0].reject(new Error("superseded"));
  await oldUpdate;
  assert.equal(plot.fetchError, null);
  assert.deepEqual(stages, [...start, ...start, "record", "redraw"]);

  stages.length = 0;
  const removedUpdate = plot.update();
  plot.remove();
  pending[2].resolve();
  await removedUpdate;
  assert.deepEqual(stages, start);
});
