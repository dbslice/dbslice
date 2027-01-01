// Compare browser layout with the shared WebGL canvas after scrolling or raising boxes.
//
// Read pixels before the browser can discard the current drawing buffer.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, openPage } from "./fixtures.mjs";

async function measureOverlap(nested) {
  const { Context } = await import("/build/dbslice.js");
  const context = new Context();
  const position = { x: 40, y: 30, width: 650, height: 400 };
  const linePlot = {
    type: "LineSeriesGL",
    position,
    data: { series: [{ itemId: 1, data: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] },
  };
  const group = {
    type: "PlotGroup",
    position,
    plots: [{ ...linePlot, position: { x: 0, y: 0, width: 610, height: 360 } }],
  };
  const board = await context.addBoardFromSpec({
    id: "overlap",
    position: { width: 800, height: 500 },
    plots: [
      nested ? group : linePlot,
      {
        type: "MetaDataHistogram",
        position: { x: 245, y: 120, width: 290, height: 210 },
        layout: { title: "Hub loss", icons: ["remove"] },
        data: { property: "loss", items: [{ itemId: 1, loss: 2 }, { itemId: 2, loss: 4 }] },
      },
    ],
  });
  board.make(document.querySelector("main"));
  await Promise.all(board.getAllBoxes.map(box => box.component.update()));

  const [lines, histogram] = board.boxes;
  const node = document.getElementById(histogram.id);
  const frame = node.getBoundingClientRect();
  const title = node.querySelector(".plot-title").getBoundingClientRect();
  const chart = node.querySelector(".plot-area").getBoundingClientRect();
  const gl = context.webgl.existingRenderer.getContext();
  const canvas = gl.canvas.getBoundingClientRect();
  const pixel = new Uint8Array(4);
  function alpha(x, y) {
    // DOM coordinates start at the top left. WebGL counts device pixels from below.
    const col = Math.floor((x - canvas.left) * devicePixelRatio);
    const row = Math.floor((canvas.bottom - y) * devicePixelRatio);
    gl.readPixels(col, row, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[3];
  }

  function sample() {
    context.webgl.redraw();
    const x = frame.left + frame.width / 2;
    const y = chart.top + chart.height / 2;
    return {
      outside: alpha(frame.left - 8, y),
      frame: alpha(frame.left + 4, y),
      title: alpha(x, title.top + title.height / 2),
      chart: alpha(x, y),
    };
  }

  const covered = sample();
  lines.raiseDiv();
  const raised = sample();
  histogram.raiseDiv();
  const coveredAgain = sample();
  histogram.component.removePlot();
  const removed = sample();
  context.dispose();
  return { covered, raised, coveredAgain, removed };
}

for (const nested of [false, true]) {
  const target = nested ? "a WebGL plot inside a group" : "a WebGL plot";
  test(`a foreground SVG box masks ${target} beneath its frame, title and chart`, async t => {
    const page = await openPage(t, "/build/obsidian/manifest.json", nested ? 1 : 2);
    await page.setContent("<!doctype html><main></main>");
    await page.addStyleTag({ path: "src/style/dbslice.css" });
    const samples = await page.evaluate(measureOverlap, nested);
    const masked = { outside: 255, frame: 0, title: 0, chart: 0 };
    const opaque = { outside: 255, frame: 255, title: 255, chart: 255 };
    assert.deepEqual(samples.covered, masked);
    assert.deepEqual(samples.raised, opaque);
    assert.deepEqual(samples.coveredAgain, masked);
    assert.deepEqual(samples.removed, opaque);
  });
}

function mountScrollableViewer() {
  const host = document.createElement("div");
  host.id = "viewport-root";
  document.body.append(host);
  const board = window.testContext.addBoardFromJson({
    position: { targetId: host.id, width: 1200, height: 600 },
    boxes: [{
      position: { x: 615, y: 100, width: 500, height: 310 },
      component: { type: "PlotGroup" },
      boxes: [
        {
          position: { x: 35, y: 0, width: 340, height: 255 },
          component: { type: "GLTFViewer", data: { url: "/test/data/smoke/item_00/model.gltf" } },
          boxes: [],
        },
        {
          position: { x: 35, y: 450, width: 220, height: 170 },
          component: { type: "DimensionSliders", data: { sliders: [] } },
          boxes: [],
        },
      ],
    }],
  });
  board.make();
  Object.assign(host.style, { position: "fixed", top: "0", left: "0", margin: "0", border: "0" });

  const group = board.boxes[0];
  const viewer = group.boxes[0].component;
  const area = document.getElementById(group.component.plotAreaId);
  const plot = document.getElementById(viewer.plotAreaId);
  const samples = {};
  viewer.scene.onAfterRender = (renderer) => {
    const key = area.scrollTop ? "partial" : "full";
    if (!viewer.modelRoot || samples[key]?.buffer[0] === renderer.domElement.width) {
      return;
    }

    const gl = renderer.getContext();
    const viewport = Array.from(gl.getParameter(gl.VIEWPORT));
    const scissor = Array.from(gl.getParameter(gl.SCISSOR_BOX));
    const [x, y, width, height] = scissor;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    // The fixture is blue against a neutral background. Rows start at the bottom.
    let first = height;
    let last = -1;
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const i = 4 * (row * width + col);
        if (pixels[i + 2] > pixels[i] + 15) {
          first = Math.min(first, row);
          last = row;
          break;
        }
      }
    }

    const rect = plot.getBoundingClientRect();
    const canvas = renderer.domElement.getBoundingClientRect();
    const css = [rect.left - canvas.left, canvas.bottom - rect.bottom, rect.width, rect.height];
    const buffer = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    samples[key] = { css, viewport, scissor, first, modelHeight: last - first + 1, buffer };
  };
  return { area, plot, samples };
}

for (const ratio of [1, 2]) {
  test(`scroll clips the model without rescaling it at pixel ratio ${ratio}`, async (t) => {
    const page = await openBoard(t, undefined, ratio);
    const fixture = await page.evaluateHandle(mountScrollableViewer);
    await page.waitForFunction(({ samples }) => Boolean(samples.full), fixture);
    const full = await fixture.evaluate(({ area, plot, samples }) => {
      area.scrollTop = plot.getBoundingClientRect().top - area.getBoundingClientRect().top + 50;
      return samples.full;
    });
    const devicePixels = (css) => css.map((value) => Math.round(value * ratio));
    assert.equal(full.css[0], 710);
    assert.deepEqual(full.viewport, devicePixels(full.css));
    assert.deepEqual(full.scissor, full.viewport);
    assert.ok(full.modelHeight > 0);

    // No explicit render call. The scroll event must trigger the next frame.
    await page.waitForFunction(({ samples }) => Boolean(samples.partial), fixture);
    const partial = await fixture.evaluate(({ samples }) => samples.partial);
    assert.deepEqual(partial.viewport, devicePixels(partial.css));
    const [x, y, width, height] = partial.viewport;
    assert.equal(height, full.viewport[3]);
    const visible = height - 50 * ratio;
    assert.deepEqual(partial.scissor, [x, y, width, visible]);

    // Allow a one-device-pixel difference from antialiasing along the silhouette.
    const expectedHeight = Math.min(full.modelHeight, visible - full.first);
    assert.ok(Math.abs(partial.modelHeight - expectedHeight) <= 1);

    await page.setViewportSize({ width: 1350, height: 850 });
    await page.waitForFunction(({ samples }) => {
      return samples.partial.buffer[0] === 1350 * window.devicePixelRatio;
    }, fixture);
    const resized = await fixture.evaluate(({ samples }) => samples.partial);
    assert.deepEqual(resized.buffer, devicePixels([1350, 850]));
    assert.deepEqual(resized.viewport, devicePixels(resized.css));
    assert.equal(resized.modelHeight, partial.modelHeight);
  });
}
