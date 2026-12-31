// Drive OrbitControls through real pointer input on the mixed board.
//
// Capture the peer's camera during rendering so a late copy cannot pass the test.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, waitForModels } from "./fixtures.mjs";

test("a tiled viewer centres once and keeps a user rotation across timesteps", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const bounds = [
    [[3, 1, -2], [5, 5, 2]],
    [[4, 2, -1], [6, 6, 3]],
  ];
  for (const [step, aabbWorld] of bounds.entries()) {
    const tile = { tileId: step, aabbWorld, url: "/test/data/smoke/item_00/model.gltf" };
    const manifest = { tiles: [tile] };
    await page.route(`**/frame-${step}.json`, (route) => route.fulfill({ json: manifest }));
  }

  const viewer = await page.evaluateHandle(() => {
    const context = window.testContext;
    context.removeBoard(window.testBoard);
    context.createDimension({ name: "frame", value: 0 });
    context.createDimension({ name: "cameraX", value: 20 });
    const board = context.addBoardFromJson({
      position: { targetId: "board-root", width: 600, height: 480 },
      boxes: [{
        position: { width: 450, height: 360 },
        component: {
          type: "ExtractTilesViewer",
          layout: { setCameraFromDimensions: { position: { x: "cameraX" } } },
          fetchData: {
            getUrlFromDimensions: {
              dimensionNames: ["frame"],
              urlTemplate: "/test/frame-${indx0}.json",
            },
          },
        },
      }],
    });
    board.make();
    return board.boxes[0].component;
  });

  const pose = () => viewer.evaluate(({ camera, controls }) => ({
    position: camera.position.toArray(),
    rotation: camera.quaternion.toArray(),
    target: controls.target.toArray(),
    zoom: camera.zoom,
  }));
  await page.waitForFunction((plot) => plot.tileManager?.tiles.has(0), viewer);
  const initial = await pose();
  // Allow round-off when OrbitControls converts between Cartesian and spherical coordinates.
  const rounded = (vector) => vector.map((value) => Number(value.toFixed(10)));
  assert.deepEqual(rounded(initial.target), [4, 3, 0]);
  assert.deepEqual(rounded(initial.position), [4, 3, 7.5]);

  // A later dimension event can move the camera after the first fit.
  await page.evaluate(() => {
    window.testContext.setDimension({ name: "cameraX", dimensionState: { value: 6 } });
  });
  const beforeDrag = await pose();
  assert.ok(Math.abs(beforeDrag.position[0] - 6) < 1e-10);
  const area = await viewer.evaluate((plot) => plot.plotAreaId);
  const rect = await page.locator(`#${area}`).boundingBox();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 25, y + 10, { steps: 3 });
  await page.mouse.up();
  const rotated = await pose();
  assert.notDeepEqual(rotated.rotation, beforeDrag.rotation);

  await page.evaluate(() => {
    window.testContext.setDimension({ name: "frame", dimensionState: { value: 1 } });
  });
  await page.waitForFunction((plot) => plot.tileManager?.tiles.has(1), viewer);
  assert.deepEqual(await pose(), rotated);
});

test("a dashboard glTF viewer refits on resize until the camera is moved", async (t) => {
  const page = await openBoard(t);
  await waitForModels(page, 4);
  const distances = await page.evaluate(() => {
    const box = window.testBoard.getAllBoxes.find(box => box.component?.componentType === "GLTFViewer");
    const viewer = box.component;
    const distance = () => viewer.controls.getDistance();
    const resize = (width) => {
      box.width = width;
      box.update();
      return distance();
    };
    const width = box.width;
    const initial = distance();
    const narrow = resize(120);
    viewer.camera.position.lerp(viewer.controls.target, 0.25);
    viewer.controls.update();
    const chosen = distance();
    const wider = resize(width);
    viewer.resetView();
    const reset = distance();
    return { initial, narrow, chosen, wider, reset, refitted: resize(120) };
  });
  assert.ok(distances.narrow > distances.initial);
  assert.equal(distances.wider, distances.chosen);
  assert.ok(Math.abs(distances.reset - distances.initial) < 1e-6);
  assert.ok(Math.abs(distances.refitted - distances.narrow) < 1e-6);
});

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

  // Resizing either viewer must preserve the local and synchronised poses.
  const resized = await fixture.evaluate(({ group, plots, pose }) => {
    for (const box of group.boxes.slice(0, 2)) {
      box.width = 120;
      box.update();
    }
    return plots.map(pose);
  });
  assert.deepEqual(resized, on.poses);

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
