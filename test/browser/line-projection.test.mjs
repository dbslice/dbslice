// Check the rendered GL line, the SVG tick positions and the projected cut endpoints together.
//
// Use the same diagonal that distinguished the data-space camera from pixel bounds.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard } from "./fixtures.mjs";

async function mountLine(t, ratio = 1) {
  const page = await openBoard(t, undefined, ratio);
  const fixture = await page.evaluateHandle(() => {
    const context = window.testContext;
    context.removeBoard(window.testBoard);
    const host = document.getElementById("board-root");
    const cuts = [{ type: "x", dimensionName: "Section", value: 0 }];
    const data = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
    const board = context.addBoardFromJson({
      position: { targetId: host.id, width: 1200, height: 550 },
      boxes: [{
        position: { x: 647, y: 90, width: 493, height: 255 },
        component: {
          type: "LineSeriesGL",
          layout: { xRange: [0, 1], yRange: [0, 1], cuts },
          data: { series: [{ itemId: "a", data }] },
        },
        boxes: [],
      }],
    });
    board.make();
    const box = board.boxes[0];
    const plot = box.component;
    const area = document.getElementById(plot.plotAreaId);
    const scene = plot.scene;
    const rendered = {};
    scene.onAfterRender = (renderer) => {
      if (rendered.blueColumns) {
        return;
      }
      const gl = renderer.getContext();
      const [x, y, width, height] = gl.getParameter(gl.VIEWPORT);
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const blue = new Set();
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 2] - pixels[i] > 20) {
          blue.add((i / 4) % width);
        }
      }
      rendered.blueColumns = blue.size;
      rendered.background = Array.from(pixels.slice(40, 44));
    };
    return { plot, box, area, rendered };
  });
  await page.waitForFunction(({ rendered }) => rendered.blueColumns !== undefined, fixture);
  return { page, fixture };
}

function measure({ plot, area }) {
  const rect = area.getBoundingClientRect();
  const { camera } = plot;
  camera.updateMatrixWorld();
  function project(point) {
    const clip = point.project(camera);
    return [(1 + clip.x) * rect.width / 2, (1 - clip.y) * rect.height / 2];
  }

  const errors = [];
  for (const axis of ["x", "y"]) {
    const ticks = plot.overlay.selectAll(".axis-" + axis + " .tick").nodes();
    if (ticks.length < 2) {
      throw new Error("Missing " + axis + " ticks");
    }
    for (const tick of ticks) {
      const point = camera.position.clone().set(0, 0, 0);
      point[axis] = tick.__data__;
      const [x, y] = project(point);
      const matrix = tick.getScreenCTM();
      const delta = axis === "x" ? matrix.e - rect.left - x : matrix.f - rect.top - y;
      errors.push(Math.abs(delta));
    }
  }

  function endpoints(line) {
    const { instanceStart, instanceEnd } = line.geometry.attributes;
    return [instanceStart, instanceEnd].map((attribute) => {
      const point = line.position.clone().fromBufferAttribute(attribute, 0);
      const projected = project(point.applyMatrix4(line.matrixWorld));
      // Both sides of the origin round to the same pixel, including negative zero.
      return projected.map((value) => Math.floor(value + 0.5));
    });
  }
  const line = plot.scene.getObjectByProperty("uuid", plot.lineUuids[0]);
  return {
    maxError: Math.max(...errors),
    line: endpoints(line),
    cut: endpoints(plot.cuts[0].line),
    size: [rect.width, rect.height],
    position: [rect.x, rect.y],
    centre: [camera.position.x, camera.position.y],
    spans: [camera.right - camera.left, camera.top - camera.bottom].map((v) => v / camera.zoom),
  };
}

async function checkView(fixture) {
  const view = await fixture.evaluate(measure);
  // D3 offsets ticks by half a CSS pixel on standard-density displays.
  assert.ok(view.maxError <= 0.51, "tick misalignment in CSS pixels: " + view.maxError);
  assert.deepEqual(view.cut.map((point) => point[1]), [view.size[1], 0]);
  return view;
}

for (const ratio of [1, 2]) {
  test(`the unit diagonal spans the axes at pixel ratio ${ratio}`, async (t) => {
    const { fixture } = await mountLine(t, ratio);
    const { blueColumns, background } = await fixture.evaluate(({ rendered }) => rendered);
    // The vertical cut at zero covers the first few columns of the line.
    assert.ok(blueColumns >= 396 * ratio, "blue columns: " + blueColumns);
    assert.equal(background[0], background[2]);
    const view = await checkView(fixture);
    assert.deepEqual(view.line, [[0, 200], [400, 0]]);
    assert.equal(view.cut[0][0], 0);
  });
}

test("whole-plot zoom, pan, individual axis gestures and resizing share one view", async (t) => {
  const { page, fixture } = await mountLine(t);
  const initial = await checkView(fixture);
  const [x, y] = initial.position;
  const [width, height] = initial.size;
  const centreX = x + width / 2;
  const centreY = y + height / 2;
  await page.mouse.move(centreX, centreY);
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(({ plot }) => plot.camera.zoom < 1, fixture);
  const zoomed = await checkView(fixture);
  assert.ok(zoomed.spans.every((span) => span > 1));

  await page.mouse.down({ button: "right" });
  await page.mouse.move(centreX + 12, centreY + 10, { steps: 3 });
  await page.mouse.up({ button: "right" });
  const panned = await checkView(fixture);
  assert.deepEqual(panned.line[0], [zoomed.line[0][0] + 12, zoomed.line[0][1] + 10]);

  await page.mouse.move(centreX, y + height + 7);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(({ plot }) => plot.camera.right < 0.5, fixture);
  const zoomX = await checkView(fixture);
  assert.ok(zoomX.spans[0] < panned.spans[0]);
  assert.equal(zoomX.spans[1], panned.spans[1]);

  await page.mouse.move(x - 7, centreY);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(({ plot }) => plot.camera.top < 0.5, fixture);
  const zoomY = await checkView(fixture);
  assert.equal(zoomY.spans[0], zoomX.spans[0]);
  assert.ok(zoomY.spans[1] < zoomX.spans[1]);

  await page.mouse.move(centreX, y + height + 7);
  await page.mouse.down();
  await page.mouse.move(centreX + 15, y + height + 7, { steps: 3 });
  await page.mouse.up();
  const panX = await checkView(fixture);
  assert.deepEqual(panX.line[0], [zoomY.line[0][0] + 15, zoomY.line[0][1]]);

  await fixture.evaluate(async ({ box, plot }) => {
    box.width += 60;
    box.height += 30;
    box.update();
    await plot.update();
  });
  const resized = await checkView(fixture);
  assert.deepEqual(resized.size, [460, 230]);
  assert.deepEqual(resized.spans, panX.spans);
  assert.deepEqual(resized.centre, panX.centre);

  // Move only the shared dimension. The next draw must use the new cut position.
  await fixture.evaluate(({ plot, rendered }) => {
    plot.scene.onAfterRender = () => {
      rendered.cutMoved = true;
    };
    plot.contextEvents.dimensions.set.state = {
      name: "Section",
      dimensionState: { value: plot.camera.position.x, brushing: false },
    };
  });
  await page.waitForFunction(({ rendered }) => rendered.cutMoved, fixture);
  const moved = await checkView(fixture);
  assert.deepEqual(moved.cut, [[230, 230], [230, 0]]);
  assert.deepEqual(moved.line, resized.line);
});

test("changed ranges refit the camera and a constant series keeps finite bounds", async (t) => {
  const { fixture } = await mountLine(t);
  await fixture.evaluate(async ({ plot }) => {
    delete plot.layout.xRange;
    delete plot.layout.yRange;
    const data = [{ x: -5, y: 0 }, { x: 15, y: 0 }];
    plot.data = { series: [{ itemId: "a", data }] };
    await plot.update();
  });
  const view = await checkView(fixture);
  assert.deepEqual(view.centre, [5, 0]);
  assert.deepEqual(view.spans, [22, 0.1]);
  assert.deepEqual(view.line, [[18, 100], [382, 100]]);
});
