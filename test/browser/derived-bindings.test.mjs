// Share the mixed board's slider with cuts on a second board.
//
// Both derived stores already contain a line when the plot mounts.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard } from "./fixtures.mjs";

test("a derived line switches stores and dimension roles independently of its cuts", async (t) => {
  const page = await openBoard(t);
  const fixture = await page.evaluateHandle(() => {
    const context = window.testContext;
    const { events, state } = context.sharedState;
    const slider = "Cut position";
    const section = "Section";
    events.dimensions.create.state = { name: section, value: null };

    function save(name, itemId) {
      const data = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
      events.derivedData.save.state = { name, itemId, data };
    }
    save("A", "first");
    save("B", "second");
    const channels = [
      ...["A", "B"].map((name) => state.derivedData.find((entry) => entry.name === name).newData),
      ...[slider, section].map((name) => state.dimensions.find((entry) => entry.name === name)),
    ];
    const counts = () => channels.map((channel) => channel.observers.length);
    const baseline = counts();

    const host = document.createElement("div");
    host.id = "derived-board";
    document.body.append(host);
    const cuts = [
      { type: "x", dimensionName: slider, value: 0.8 },
      { type: "y", dimensionName: section, value: 0 },
    ];
    const board = context.addBoardFromJson({
      position: { targetId: host.id, width: 400, height: 260 },
      boxes: [{
        position: { x: 0, y: 0, width: 360, height: 240 },
        component: {
          type: "LineSeries",
          layout: { cuts },
          fetchData: { derivedDataName: "A", dataFilterType: "lineSeriesFromDerivedData" },
        },
        boxes: [],
      }],
    });
    board.make();
    const lines = board.boxes[0].component;
    return { lines, slider, section, events, save, counts, baseline };
  });
  const series = (name) => page.locator(`.plot-series[series-name="${name}"]`);
  await series("first").waitFor({ state: "attached" });

  const roles = await fixture.evaluate(({ lines, slider, section, events, counts }) => {
    const initial = lines.cuts.map((cut) => cut.value);
    const changes = [];
    const follow = (name) => lines.bindDimensions({
      role: "data",
      names: [name, name],
      initialValues: new Map([[name, 0.9]]),
      onChange(key, state) {
        changes.push([key, state.value]);
      },
    }).get(name);
    const reads = [follow(slider), follow(section)];
    events.dimensions.set.state = { name: slider, dimensionState: { value: 0.3, brushing: false } };
    events.dimensions.set.state = { name: section, dimensionState: { value: 0.7, brushing: false } };
    const live = lines.cuts.map((cut) => cut.value);
    return { initial, reads, changes, live, counts: counts() };
  });
  assert.deepEqual(roles, {
    initial: [0.5, 0], reads: [0.5, 0], changes: [["Section", 0.7]],
    live: [0.3, 0.7], counts: [1, 0, 2, 2],
  });
  assert.equal(await page.getByRole("slider", { name: "Cut position" }).inputValue(), "0.3");

  await fixture.evaluate(({ lines }) => lines.bindDerivedData({ name: "B" }));
  await series("second").waitFor({ state: "attached" });
  assert.equal(await series("first").count(), 0);
  const switched = await fixture.evaluate(async ({ lines, save, counts }) => {
    const before = lines.data;
    save("A", "obsolete");
    await new Promise(requestAnimationFrame);
    return { unchanged: lines.data === before, counts: counts() };
  });
  assert.deepEqual(switched, { unchanged: true, counts: [0, 1, 2, 2] });
  await fixture.evaluate(({ save }) => save("B", "third"));
  await series("third").waitFor({ state: "attached" });

  const end = await fixture.evaluate(({ lines, counts, baseline }) => {
    lines.removePlot();
    return { counts: counts(), baseline };
  });
  assert.deepEqual(end.counts, end.baseline);
});
