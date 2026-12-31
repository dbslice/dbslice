// Follow one TM3 cut through the shared store into both line renderers.
//
// The fixture is a 20 by 20 grid at X = 0.5. A cut halfway through a row
// crosses two triangles per cell, while a cut along a row follows its 20 edges.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { interpolateSpectral } from "d3-scale-chromatic";
import { rgb } from "d3v7";
import { openBoard } from "./fixtures.mjs";

function mountProfiles() {
  const context = window.testContext;
  context.removeBoard(window.testBoard);

  const cut = { type: "x", dimensionName: "meshX", value: 0.525, dataStoreName: "profile" };
  const fetchData = { derivedDataName: "profile", dataFilterType: "lineSeriesFromDerivedData" };
  const components = [
    {
      type: "PlotGroup",
      ctrl: {
        type: "TriMesh3D",
        layout: {
          width: 340,
          height: 290,
          showXAxis: true,
          showYAxis: true,
          vScale: [0.5, 1.25],
          cuts: [cut],
        },
        fetchData: {
          itemIds: ["item_00"],
          urlTemplate: "/test/data/${itemId}/f_plane_xmid.tm3",
          buffer: true,
        },
      },
    },
    { type: "LineSeries", layout: { segmentedLine: true }, fetchData },
    {
      type: "LineSeriesGL",
      fetchData: { ...fetchData, dataFilterConfig: { joinSegments: true } },
    },
  ];
  const board = context.addBoardFromJson({
    position: { targetId: "board-root", width: 1200, height: 350 },
    boxes: components.map((component, index) => ({
      position: { x: index * 400, y: 0, width: 380, height: 320 },
      component,
      boxes: [],
    })),
  });
  board.make();
  const [group, svgBox, glBox] = board.boxes;
  function setCut(value, brushing) {
    context.sharedState.events.dimensions.set.state = {
      name: cut.dimensionName,
      dimensionState: { value, brushing },
    };
  }
  return { group, svg: svgBox.component, gl: glBox.component, setCut };
}

function profilesVisible({ svg, gl }) {
  return !svg.plotAreaSel.select("path.line").empty() && gl.lineRenderer?.lines.length === 1;
}

function readCentrePixel({ group }) {
  const mesh = group.boxes[0].component;
  return new Promise((resolve) => {
    const previous = mesh.scene.onAfterRender;
    mesh.scene.onAfterRender = (renderer) => {
      mesh.scene.onAfterRender = previous;
      const gl = renderer.getContext();
      const [x, y, width, height] = gl.getParameter(gl.VIEWPORT);
      const pixel = new Uint8Array(4);
      gl.readPixels(x + width / 2, y + height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      resolve(Array.from(pixel.slice(0, 3)));
    };
    mesh.requestRender();
  });
}

test("a mesh cut publishes one profile per item on mount and release", async (t) => {
  const page = await openBoard(t);
  const fixture = await page.evaluateHandle(mountProfiles);
  await page.waitForFunction(profilesVisible, fixture);

  // The centre pixel lies close to the peak at Y = Z = 0.5, clear of the initial cut.
  // Allow for subpixel positioning and quantisation in the 512-colour texture.
  const centreline = JSON.parse(await readFile("test/data/item_00/f_line_z.json", "utf8"));
  const peak = centreline[10].y;
  const colour = rgb(interpolateSpectral(1 - (peak - 0.5) / (1.25 - 0.5)));
  const expected = [colour.r, colour.g, colour.b];
  const pixel = await fixture.evaluate(readCentrePixel);
  assert.ok(pixel.every((value, i) => Math.abs(value - expected[i]) < 6),
    `Peak colour was ${pixel}, expected close to ${expected}`);

  const initial = await fixture.evaluate((state) => {
    const { group, svg, gl } = state;
    const mesh = group.boxes[0].component;
    const line = mesh.meshRenderer.cutLineMeshes.get("meshX");
    const joinedLine = gl.lineRenderer.lines[0];
    const row = svg.derivedDataStore.data[0];
    const getCutLine = mesh.getCutLine.bind(mesh);
    state.calls = 0;
    mesh.getCutLine = (...args) => {
      state.calls++;
      return getCutLine(...args);
    };
    state.mesh = mesh;
    state.row = row;
    return {
      type: line.type,
      positions: Array.from(line.geometry.attributes.instanceStart.array),
      itemIds: [row.itemId, svg.data.series[0].itemId, gl.data.series[0].itemId],
      segments: row.data,
      path: svg.plotAreaSel.select("path.line").attr("d"),
      extent: svg.lineRenderer.xDataRange,
      joined: gl.data.series[0].data,
      joinedIntervals: joinedLine.geometry.instanceCount,
    };
  });
  assert.deepEqual(initial.itemIds, ["item_00", "item_00", "item_00"]);
  assert.equal(initial.type, "LineSegments2");
  assert.equal(initial.positions.length, 40 * 6);
  assert.equal(initial.segments.length, 40);
  assert.deepEqual(initial.extent, [0, 1]);
  assert.equal(initial.path.match(/M/g).length, 40);
  assert.equal(initial.path.match(/L/g).length, 40);
  assert.doesNotMatch(initial.path, /NaN|Infinity/);

  // Each independent XYZ pair must cover exactly its profile interval.
  // Allow for Float32 rounding of the mesh coordinates and GPU attributes.
  for (const [i, segment] of initial.segments.entries()) {
    assert.equal(segment.length, 2);
    const span = Math.abs(segment[1][0] - segment[0][0]);
    assert.ok(Math.abs(span - 1 / 40) < 1e-6);
    for (const [j, point] of segment.entries()) {
      assert.equal(point.length, 2);
      assert.ok(point.every(Number.isFinite));
      const offset = i * 6 + j * 3;
      const [x, y, z] = initial.positions.slice(offset, offset + 3);
      assert.equal(x, 0.5);
      assert.ok(Math.abs(y - 0.525) < 1e-6);
      assert.ok(Math.abs(z - point[0]) < 1e-6);
    }
  }
  assert.equal(initial.joined.length, 41);
  assert.equal(initial.joinedIntervals, 40);
  for (const [i, point] of initial.joined.entries()) {
    assert.ok(Math.abs(point.x - i / 40) < 1e-6);
    assert.ok(initial.segments.flat().some(([x, y]) => point.x === x && point.y === y));
  }

  const brush = await fixture.evaluate(async (state) => {
    const before = state.row.data;
    state.setCut(0.475, true);
    state.setCut(0.5, true);
    await new Promise(requestAnimationFrame);
    return { calls: state.calls, unchanged: state.row.data === before };
  });
  assert.deepEqual(brush, { calls: 0, unchanged: true });

  await fixture.evaluate(({ setCut }) => setCut(0.5, false));
  await page.waitForFunction(({ svg, gl }) => {
    return svg.data.series[0].data.length === 20 && gl.data.series[0].data.length === 21;
  }, fixture);
  const released = await fixture.evaluate(({ calls, row, svg, gl, mesh }) => {
    const rows = svg.derivedDataStore.data;
    const line = mesh.meshRenderer.cutLineMeshes.get("meshX");
    return {
      calls, sameRow: rows.length === 1 && rows[0] === row,
      segments: line.geometry.instanceCount,
      profile: gl.data.series[0].data,
      path: svg.plotAreaSel.select("path.line").attr("d"),
    };
  });
  assert.equal(released.calls, 1);
  assert.ok(released.sameRow);
  assert.equal(released.segments, 20);
  assert.equal(released.path.match(/M/g).length, 20);

  // At Y = 0.5 the grey intersection now covers the centre pixel.
  assert.deepEqual(await fixture.evaluate(readCentrePixel), [208, 213, 219]);
  // The fixture generator also wrote the centreline directly, rounded to five decimals.
  assert.equal(released.profile.length, centreline.length);
  for (const [index, point] of released.profile.entries()) {
    assert.ok(Math.abs(point.x - centreline[index].x) < 1e-6);
    assert.ok(Math.abs(point.y - centreline[index].y) < 5.1e-6);
  }

  await fixture.evaluate(({ setCut }) => setCut(2, false));
  await page.waitForFunction(({ svg, gl }) => {
    return svg.plotAreaSel.select("path.line").empty() && !gl.lineRenderer.lines.length;
  }, fixture);
  const empty = await fixture.evaluate(({ mesh, row }) => ({
    line: mesh.meshRenderer.cutLineMeshes.has("meshX"), profile: row.data,
  }));
  assert.deepEqual(empty, { line: false, profile: [] });

  await fixture.evaluate(({ mesh, setCut }) => {
    mesh.layout.cutWhileBrushing = true;
    setCut(0.525, true);
  });
  await page.waitForFunction(profilesVisible, fixture);
  assert.equal(await fixture.evaluate(({ row }) => row.data.length), 40);
});

test("dragging a zoomed mesh previews the cut and evaluates it once on release", async (t) => {
  const page = await openBoard(t);
  const fixture = await page.evaluateHandle(mountProfiles);
  await page.waitForFunction(profilesVisible, fixture);
  const centre = await fixture.evaluate((state) => {
    const box = state.group.boxes[0];
    const mesh = box.component;
    state.mesh = mesh;
    state.calls = 0;
    const evaluate = mesh.getCutLine.bind(mesh);
    mesh.getCutLine = (...args) => {
      state.calls++;
      return evaluate(...args);
    };
    state.before = state.svg.derivedDataStore.data[0].data;
    const area = document.getElementById(mesh.plotAreaId);
    const rect = area.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(({ mesh }) => mesh.camera.zoom > 1, fixture);

  const route = await fixture.evaluate(({ mesh }) => {
    const rect = document.getElementById(mesh.plotAreaId).getBoundingClientRect();
    function screenX(worldY) {
      const point = mesh.camera.position.clone().set(0.5, worldY, 0.5);
      return rect.left + (point.project(mesh.camera).x + 1) * rect.width / 2;
    }
    return { start: screenX(0.525), end: screenX(0.65), zoom: mesh.camera.zoom };
  });
  await page.mouse.move(route.start, centre.y);
  await page.mouse.down();
  await page.mouse.move(route.end, centre.y, { steps: 5 });
  const preview = await fixture.evaluate(({ mesh, before, calls, svg }) => {
    const cut = mesh.cuts[0];
    return {
      brushing: cut.brushing,
      guideY: cut.guide?.position.y,
      oldProfile: svg.derivedDataStore.data[0].data === before,
      calls,
    };
  });
  assert.ok(preview.brushing);
  assert.ok(Math.abs(preview.guideY - 0.65) < 0.005);
  assert.ok(preview.oldProfile);
  assert.equal(preview.calls, 0);
  await page.mouse.up();
  await page.waitForFunction(({ mesh, calls }) => !mesh.cuts[0].guide && calls === 1, fixture);

  const result = await fixture.evaluate(async ({ mesh, group, svg, before }) => {
    const line = mesh.meshRenderer.cutLineMeshes.get("meshX");
    const box = group.boxes[0];
    box.width += 20;
    box.update();
    await mesh.update();
    await new Promise(requestAnimationFrame);
    return {
      sameLine: mesh.meshRenderer.cutLineMeshes.get("meshX") === line,
      changed: svg.derivedDataStore.data[0].data !== before,
      value: line.geometry.attributes.instanceStart.getY(0),
      zoom: mesh.camera.zoom,
      brushing: mesh.cuts[0].brushing,
    };
  });
  assert.ok(result.sameLine && result.changed);
  assert.ok(Math.abs(result.value - preview.guideY) < 1e-6);
  assert.equal(result.zoom, route.zoom);
  assert.equal(result.brushing, false);

  const calls = await fixture.evaluate(async (state) => {
    state.setCut(0.2, false);
    state.mesh.removePlot();
    await new Promise(requestAnimationFrame);
    return state.calls;
  });
  assert.equal(calls, 1);
});

test("a cut at zero follows a static item across single and multiple surfaces", async (t) => {
  const page = await openBoard(t);
  const fixture = await page.evaluateHandle(async () => {
    const context = window.testContext;
    context.removeBoard(window.testBoard);
    async function readBuffer(name) {
      const response = await fetch(`/test/data/item_00/${name}.tm3`);
      return response.arrayBuffer();
    }
    const plane = await readBuffer("f_plane_xmid");
    const stack = await readBuffer("f_planes_all_x");
    const cut = { type: "y", dimensionName: "meshY", value: 0, dataStoreName: "profile" };
    const board = context.addBoardFromJson({
      position: { targetId: "board-root", width: 700, height: 480 },
      boxes: [{
        position: { x: 0, y: 0, width: 400, height: 320 },
        component: {
          type: "TriMesh3D",
          itemId: 0,
          data: plane,
          layout: {
            cuts: [cut], vScale: [0, 1], showColorBar: true,
            showXAxis: true, showYAxis: true, xLabel: "Y", yLabel: "Z",
          },
        },
        boxes: [],
      }],
    });
    board.make();
    const mesh = board.boxes[0].component;
    const stores = context.sharedState.state.derivedData;
    return { mesh, stores, plane, stack };
  });
  const ready = ({ mesh }) => mesh.meshRenderer.cutLineMeshes.has("meshY");
  await page.waitForFunction(ready, fixture);
  const initial = await fixture.evaluate(async ({ mesh, stores }) => {
    const row = stores.find((store) => store.name === "profile").data[0];
    const before = mesh.meshRenderer.cutLineMeshes.get("meshY");
    const texture = mesh.meshRenderer.textureLUT;
    mesh.layout.vScale[1] = 2;
    await mesh.update();
    await new Promise(requestAnimationFrame);
    const overlay = mesh.overlay.node();
    const gradient = overlay.querySelector(".color-bar linearGradient");
    return {
      id: row.itemId,
      segments: row.data.length,
      orthographic: mesh.camera.isOrthographicCamera,
      recoloured: mesh.meshRenderer.textureLUT !== texture && mesh.meshRenderer.vScale[1] === 2,
      reused: mesh.meshRenderer.cutLineMeshes.get("meshY") === before,
      xTitle: overlay.querySelector(".x-axis-label").textContent,
      yTitle: overlay.querySelector(".y-axis-label").textContent,
      legend: overlay.querySelector(".color-bar-rect").getAttribute("fill") === `url(#${gradient.id})`,
      ticks: mesh.overlay.selectAll(".color-bar-axis .tick").data(),
    };
  });
  assert.deepEqual(initial, {
    id: 0, segments: 20, orthographic: true, recoloured: true, reused: true,
    xTitle: "Y →", yTitle: "↑ Z", legend: true, ticks: [0, 0.5, 1, 1.5, 2],
  });

  await fixture.evaluate(async ({ mesh, stack }) => {
    mesh.scheduleCutEvaluation("meshY");
    mesh.data = stack;
    await mesh.update();
  });
  await page.waitForFunction(ready, fixture);
  const stacked = await fixture.evaluate(async ({ mesh, stack, stores }) => {
    const geometry = mesh.meshRenderer.cutLineMeshes.get("meshY").geometry;
    const { instanceStart, instanceEnd } = geometry.attributes;
    const layers = new Set();
    for (let i = 0; i < geometry.instanceCount; i++) {
      if (instanceStart.getX(i) !== instanceEnd.getX(i) ||
          instanceStart.getZ(i) !== 0 || instanceEnd.getZ(i) !== 0) {
        throw new Error("A cut segment left its surface or the Z = 0 plane.");
      }
      layers.add(instanceStart.getX(i));
    }
    const controls = mesh.controls;
    mesh.data = stack.slice(0);
    await mesh.update();
    await new Promise(requestAnimationFrame);
    const rows = stores.find((store) => store.name === "profile").data;
    return {
      perspective: mesh.camera.isPerspectiveCamera,
      axes: mesh.overlay.selectAll(".axis-x, .axis-y").size(),
      sameControls: mesh.controls === controls,
      layers: [...layers].sort(),
      segments: geometry.instanceCount,
      profiles: rows.map((row) => [row.itemId, row.data.length]),
    };
  });
  assert.deepEqual(stacked, {
    perspective: true,
    axes: 0,
    sameControls: true,
    layers: [0, 0.5, 1],
    segments: 60,
    profiles: [[0, 60]],
  });

  await fixture.evaluate(async ({ mesh, plane }) => {
    mesh.data = plane;
    await mesh.update();
  });
  await page.waitForFunction(ready, fixture);
  const restored = await fixture.evaluate(({ mesh }) => ({
    orthographic: mesh.camera.isOrthographicCamera,
    value: mesh.cuts[0].value,
    segments: mesh.meshRenderer.cutLineMeshes.get("meshY").geometry.instanceCount,
  }));
  assert.deepEqual(restored, { orthographic: true, value: 0, segments: 20 });
});
