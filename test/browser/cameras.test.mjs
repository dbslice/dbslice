// Drive OrbitControls through real pointer input on the mixed board.
//
// Capture the peer's camera during rendering so a late copy cannot pass the test.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, waitForModels } from "./fixtures.mjs";

test("group cameras follow a local drag only when both viewers enable sync", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  await page.locator(".plot-series").nth(3).waitFor();
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));

  const fixture = await page.evaluateHandle(() => {
    const group = window.testBoard.boxes.find((box) => box.component.ctrl);
    const plots = group.boxes.map((box) => box.component);
    const [source, peer] = plots;
    const calls = { updates: 0, publishers: [], draws: [] };
    for (const plot of plots) {
      const update = plot.update.bind(plot);
      plot.update = (...args) => {
        calls.updates++;
        return update(...args);
      };
      const publish = plot.publishSharedCameraState.bind(plot);
      plot.publishSharedCameraState = () => {
        calls.publishers.push(plot.itemId);
        publish();
      };
    }

    function pose({ camera, controls }) {
      return [
        ...camera.position.toArray(), ...camera.quaternion.toArray(),
        ...controls.target.toArray(), camera.zoom,
      ].map((value) => Number(value.toFixed(8)));
    }
    peer.layout.cameraSync = true;
    peer.scene.onBeforeRender = () => {
      if (calls.publishers.length) {
        calls.draws.push({ source: pose(source), peer: pose(peer) });
      }
    };
    return { group, plots, source, calls, pose };
  });

  const route = await fixture.evaluate(({ source }) => {
    const area = document.getElementById(source.plotAreaId);
    const bounds = area.getBoundingClientRect();
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    return {
      x, y,
      local: source.controls.domElement === area && document.elementFromPoint(x, y) === area,
      canvas: getComputedStyle(source.renderer.domElement).pointerEvents,
    };
  });
  assert.equal(route.local, true);
  assert.equal(route.canvas, "none");

  async function rotate() {
    await page.mouse.move(route.x, route.y);
    await page.mouse.down();
    await page.mouse.move(route.x + 30, route.y + 15, { steps: 4 });
    await page.mouse.up();
    return fixture.evaluate(async ({ plots, calls, pose }) => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return { poses: plots.map(pose), ...calls };
    });
  }

  const initial = await fixture.evaluate(({ plots, pose }) => plots.map(pose));
  const off = await rotate();
  assert.notDeepEqual(off.poses[0], initial[0]);
  assert.deepEqual(off.poses.slice(1), initial.slice(1));
  assert.deepEqual(off.publishers, []);

  // A rotation alone preserves the default target and perspective zoom.
  const sourceId = await fixture.evaluate(({ source }) => {
    source.layout.cameraSync = true;
    source.controls.target.addScalar(0.2);
    source.camera.zoom = 1.3;
    source.camera.updateProjectionMatrix();
    return source.itemId;
  });
  const on = await rotate();
  assert.ok(on.draws.length > 0);
  for (const draw of on.draws) {
    assert.deepEqual(draw.peer, draw.source);
  }
  assert.deepEqual(on.poses[1], on.poses[0]);
  assert.deepEqual(on.poses.slice(2), initial.slice(2));
  assert.deepEqual([...new Set(on.publishers)], [sourceId]);
  assert.equal(on.updates, 0);
  assert.deepEqual(requests, []);

  const cleanup = await fixture.evaluate(({ group, plots }) => {
    const render = group.component.boardEvents.webgl.render;
    const bindings = plots.map((plot) => ({
      controls: plot.controls,
      handlers: Object.entries(plot._controlHandlers),
    }));
    group.component.removePlot();
    const disconnected = bindings.every(({ controls, handlers }) => {
      const wheel = new WheelEvent("wheel", { cancelable: true });
      const handled = !controls.domElement.dispatchEvent(wheel);
      return !handled && handlers.every(([type, fn]) => !controls.hasEventListener(type, fn));
    });
    return {
      observers: render.observers.filter((entry) => entry.data).length,
      released: plots.every((plot) => plot.controls === null),
      disconnected,
    };
  });
  assert.deepEqual(cleanup, { observers: 0, released: true, disconnected: true });
});
