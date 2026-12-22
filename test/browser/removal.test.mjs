// Remove a board with pending plot and scheduler work, then reuse the target.
//
// The second board shares the same context and must continue drawing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, waitForModels } from "./fixtures.mjs";

test("board removal is terminal and preserves the context and sibling board", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const fixture = await page.evaluateHandle(() => {
    const context = window.testContext;
    const target = document.createElement("div");
    target.id = "second-target";
    target.className = "host";
    target.style.padding = "2px";
    const original = document.createElement("span");
    target.append(original);
    document.body.append(target);

    const position = { targetId: target.id, width: 240, height: 200 };
    const board = context.addBoardFromJson({
      position,
      boxes: [{
        position: { x: 0, y: 0, width: 200, height: 180 },
        component: { type: "GLTFViewer", data: { url: "/test/data/smoke/item_00/model.gltf" } },
        boxes: [],
      }],
    });
    board.make();
    return { board, target, original, position, viewer: board.boxes[0].component };
  });
  await page.waitForFunction(({ viewer }) => Boolean(viewer.modelRoot), fixture);

  const removed = await fixture.evaluate(async ({ board, viewer }) => {
    const context = window.testContext;
    const primary = window.testBoard;
    const plots = primary.getAllBoxes.map((box) => box.component);
    const { scheduler } = primary.sharedState.services;
    const { boxes, webgl, ui } = primary.sharedState.events;
    const renderer = context.sharedState.services.renderer;
    const render = renderer.render.bind(renderer);
    let siblingDraws = 0;
    renderer.render = (scene, camera) => {
      if (scene === viewer.scene) {
        siblingDraws++;
      }
      return render(scene, camera);
    };

    let jobs = 0;
    for (const plot of plots) {
      plot.requestUpdate();
    }
    scheduler.markDirty();
    scheduler.scheduleJob("pending", () => jobs++);
    primary.remove();
    primary.remove();
    scheduler.scheduleJob("late", () => jobs++);
    ui.setTrafficLight.state = "fetching";
    await new Promise(requestAnimationFrame);
    renderer.render = render;

    const filter = context.metaData.filters[0];
    const channels = [boxes.update, webgl.render, ui.setTrafficLight,
      filter.itemIdsInFilter, filter.highlightItemIds];
    return {
      unregistered: !context.getBoardById(primary.id) && !context.removeBoard(primary.id),
      released: plots.every((plot) => plot.removed && !plot.subscriptions.length &&
        plot._pendingFrame === null),
      remaining: primary.getAllBoxes.length,
      listeners: channels.map((channel) => channel.observers.length),
      stopped: scheduler.stopped,
      jobs,
      fetchCount: primary.fetchCount,
      sibling: context.getBoardById(board.id) === board && viewer.renderer === renderer &&
        siblingDraws > 0 && !board.sharedState.services.scheduler.stopped,
    };
  });
  assert.deepEqual(removed, {
    unregistered: true, released: true, remaining: 0, listeners: [0, 0, 0, 0, 0],
    stopped: true, jobs: 0, fetchCount: 0, sibling: true,
  });
  assert.equal(await page.locator("#board-root > *").count(), 0);

  const reused = await fixture.evaluate(({ board, target, original, position }) => {
    const context = window.testContext;
    const byId = context.removeBoard(board.id);
    const restored = document.getElementById(position.targetId) === target &&
      target.className === "host" && target.style.padding === "2px" &&
      target.children.length === 1 && target.firstChild === original;
    const replacement = context.addBoardFromJson({ position, boxes: [] });
    replacement.make();
    const mounted = target.id === replacement.id && target.querySelectorAll(".modal").length === 1;
    const byObject = context.removeBoard(replacement);
    return { byId, restored, mounted, byObject, count: context.boards.length };
  });
  assert.deepEqual(reused, { byId: true, restored: true, mounted: true, byObject: true, count: 0 });
});
