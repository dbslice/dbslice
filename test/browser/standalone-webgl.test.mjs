// Compare the same stator GLB on the board and on an independent WebGL canvas.
//
// Read pixels during the render pass, before the browser recycles the drawing buffer.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard, openPage, waitForModels } from "./fixtures.mjs";

async function standalone(t) {
  const page = await openPage(t, "/test/plot-tests/webgl/index.html");
  await page.waitForFunction(() => Boolean(window.testView?.model.modelRoot));
  return page;
}

function inspectFrame() {
  const view = window.testView ?? window.testBoard.boxes[0].component;
  const root = window.testView ? view.model.modelRoot : view.modelRoot;
  const mesh = root.getObjectByProperty("isMesh", true);
  const { camera, controls } = view;
  const scene = root.parent;
  const lights = [];
  scene.traverse(node => {
    if (node.isLight) {
      lights.push([node.type, node.intensity, node.color.getHex(), node.position.toArray()]);
    }
  });

  let coloured = 0;
  scene.onAfterRender = renderer => {
    const gl = renderer.getContext();
    const [x, y, width, height] = gl.getParameter(gl.VIEWPORT);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    // Both hosts have a grey background. Count red or blue regions of the model.
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - pixels[i + 2]) > 30) {
        coloured++;
      }
    }
  };
  if (window.testView) {
    view.reset();
  } else {
    view.renderScene();
  }
  delete scene.onAfterRender;

  const rounded = vector => vector.toArray().map(value => +value.toFixed(9));
  return {
    coloured,
    position: rounded(camera.position),
    target: rounded(controls.target),
    damping: controls.enableDamping,
    up: camera.up.toArray(),
    projection: [camera.fov, camera.aspect],
    lights,
    vertices: mesh.geometry.attributes.position.count,
    colours: mesh.geometry.attributes.color.count,
    material: [mesh.material.type, mesh.material.vertexColors],
  };
}

test("the stator has matching geometry, shading, lighting and framing in both hosts", async t => {
  const page = await standalone(t);
  const board = await openBoard(t, "/test/plot-tests/webgl/board.html");
  await waitForModels(board, 1);
  const paths = await page.evaluate(() => performance.getEntriesByType("resource")
    .map(entry => new URL(entry.name).pathname));
  assert.ok(!paths.includes("/build/dbslice.js"));

  const { coloured, ...model } = await page.evaluate(inspectFrame);
  const { coloured: boardPixels, ...expected } = await board.evaluate(inspectFrame);
  assert.deepEqual(model, expected);
  assert.equal(model.damping, false);
  assert.equal(model.vertices, 32890);
  assert.equal(model.colours, model.vertices);
  assert.deepEqual(model.material, ["MeshPhongMaterial", true]);
  assert.deepEqual(model.up, [0, 0, 1]);
  assert.equal(model.lights.length, 2);
  assert.ok(coloured > 1000);
  // Allow small differences in antialiasing between the two drawing buffers.
  assert.ok(Math.abs(coloured - boardPixels) < coloured * 0.01);
});

test("orbit, zoom, reset, resize and dispose the independent canvas", async t => {
  const page = await standalone(t);
  const pose = () => page.evaluate(() => {
    const { camera, controls } = window.testView;
    return {
      position: camera.position.toArray().map(value => +value.toFixed(9)),
      distance: +controls.getDistance().toFixed(9),
    };
  });
  const initial = await pose();
  const canvas = page.locator("#model canvas");
  await canvas.scrollIntoViewIfNeeded();
  const rect = await canvas.boundingBox();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y + 20, { steps: 4 });
  await page.mouse.up();
  assert.notDeepEqual((await pose()).position, initial.position);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(d => window.testView.controls.getDistance() < d * 0.99, initial.distance);
  const zoomed = await pose();

  const host = page.locator("#model");
  await host.evaluate(element => {
    element.style.width = "400px";
  });
  await page.waitForFunction(() => {
    const { canvas, camera } = window.testView;
    return canvas.width === 400 && camera.aspect === canvas.width / canvas.height;
  });
  assert.deepEqual(await pose(), zoomed);
  await host.evaluate(element => {
    element.style.width = "";
  });
  await page.waitForFunction(width => window.testView.canvas.width === width, rect.width);
  await page.getByRole("button", { name: "Reset view" }).click();
  assert.deepEqual(await pose(), initial);

  const disposed = await page.evaluate(() => {
    const view = window.testView;
    const root = view.model.modelRoot;
    const mesh = root.getObjectByProperty("isMesh", true);
    const counts = { geometry: 0, material: 0 };
    mesh.geometry.addEventListener("dispose", () => counts.geometry++);
    mesh.material.addEventListener("dispose", () => counts.material++);
    view.destroy();
    view.destroy();
    return { ...counts, detached: !root.parent && !view.canvas.isConnected };
  });
  assert.deepEqual(disposed, { geometry: 1, material: 1, detached: true });
});

test("public figures allocate a canvas on demand and recover a shared context", async t => {
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  const requests = [];
  page.on("request", request => requests.push(new URL(request.url()).pathname));
  await page.evaluate(async () => {
    const { mountFigure } = await import("/build/figures.js");
    const main = document.querySelector("main");
    window.histogram = mountFigure(main, {
      version: 1, id: "value", type: "MetaDataHistogram",
      data: { property: "x", items: [{ itemId: 0, x: 1 }] },
    });
  });
  assert.deepEqual(requests, ["/build/figures.js", "/build/dbslice.js"]);
  assert.equal(await page.locator("canvas").count(), 0);
  await page.evaluate(async () => {
    const { mountFigure } = await import("/build/figures.js");
    const view = mountFigure(document.querySelector("main"), {
      version: 1, id: "shape", type: "GLTFViewer", data: { url: "./assets/run_190.glb" },
    }, {
      async readAsset(url, signal) {
        const file = await fetch(new URL(url, location.origin + "/test/plot-tests/markdown/"), { signal });
        return file.arrayBuffer();
      },
    });
    await view.ready;
    window.model = view;
  });
  const canvas = page.locator("body > canvas.dbslice-canvas");
  await canvas.evaluate(el => {
    window.extension = el.getContext("webgl2").getExtension("WEBGL_lose_context");
    extension.loseContext();
  });
  const alert = page.getByRole("alert").filter({ hasText: "WebGL context was lost" });
  await alert.waitFor();
  assert.equal(await page.locator("main output").textContent(), "1 of 1 cases");
  await page.evaluate(() => extension.restoreContext());
  await alert.waitFor({ state: "detached" });
  assert.equal(await canvas.evaluate(el => el.getContext("webgl2").isContextLost()), false);
  await page.evaluate(() => {
    model.destroy();
    histogram.destroy();
  });
  assert.equal(await page.locator("canvas, .board").count(), 0);
});
