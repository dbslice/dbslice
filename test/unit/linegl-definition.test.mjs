// Exercise WebGL profile drawing, camera updates and selection without a browser.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Observable } from "board-box";
import { select } from "d3v7";
import * as THREE from "three";
import * as LineSeriesGL from "dbslice/plot/LineSeriesGL.js";
import { validatePlot } from "dbslice/plot/validatePlot.js";

const series = [
  { itemId: 1, cKey: "A", data: [{ x: 0, y: -1 }, { x: 4, y: 1 }] },
  { itemId: "1", cKey: "B", data: [{ x: 0, y: 1 }, { x: 4, y: -1 }] },
];
const cuts = [{ type: "x", dimensionName: "Section" }];
const colourMap = ["#123456", "#789abc"];

test("WebGL profile declarations check typed IDs, ranges, formats and shared cuts", () => {
  const data = { filterId: "cases", series };
  const layout = { xRange: [4, 0], yTickFormat: ".2f", cuts, colourMap, panZoom: false };
  const inputs = { data, layout, state: {} };
  const before = structuredClone(inputs);
  assert.equal(validatePlot(LineSeriesGL, inputs), inputs);
  assert.deepEqual(inputs, before);
  const check = options => validatePlot(LineSeriesGL, { data, layout: options });
  assert.throws(() => check({ yRange: [1, 1] }), /yRange/);
  assert.throws(() => check({ xTickFormat: "bogus" }), /xTickFormat/);
  assert.throws(() => check({ cuts: [...cuts, ...cuts] }), /dimension names/);
  assert.throws(() => check({ lineWidth: 0 }), /lineWidth/);
  assert.throws(() => validatePlot(LineSeriesGL, {
    data: { series: [series[0], series[0]] },
  }), /Duplicate itemId/);
});

function endpoints(line) {
  const { instanceStart, instanceEnd } = line.geometry.attributes;
  return [instanceStart, instanceEnd].map(point => [point.getX(0), point.getY(0)]);
}

test("a standalone orthographic camera drives scales and cuts through gestures and resize", () => {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera();
  camera.position.z = 10;
  const controls = { target: new THREE.Vector3() };
  const renderer = new LineSeriesGL.Renderer({ scene, camera, controls });
  const layout = { xRange: [0, 4], yRange: [-1, 1], cuts };
  const inputs = { series, width: 400, height: 200, layout };
  const before = structuredClone(inputs);
  renderer.update(inputs);
  const cut = renderer.cutLineMeshes.get("Section");
  assert.deepEqual(endpoints(cut), [[2, -1], [2, 1]]);
  assert.deepEqual(endpoints(renderer.lines[0]), [[0, -1], [4, 1]]);
  assert.deepEqual(controls.target.toArray(), [2, 0, 0]);

  camera.zoom = 2;
  camera.position.y = 1;
  renderer.updateView();
  assert.deepEqual(renderer.xScale.domain(), [1, 3]);
  assert.deepEqual(renderer.yScale.domain(), [0.5, 1.5]);
  assert.deepEqual(endpoints(cut), [[2, 0.5], [2, 1.5]]);
  renderer.update({ ...inputs, width: 500 });
  assert.equal(renderer.cutLineMeshes.get("Section"), cut);
  assert.deepEqual(renderer.xScale.range(), [0, 500]);
  assert.deepEqual(renderer.yScale.domain(), [0.5, 1.5]);
  assert.deepEqual(cut.material.resolution.toArray(), [500, 200]);
  assert.deepEqual(inputs, before);
  renderer.destroy();
});

test("replacing and clearing WebGL profiles disposes only the renderer's own resources", () => {
  const scene = new THREE.Scene();
  const light = new THREE.AmbientLight();
  scene.add(light);
  const renderer = new LineSeriesGL.Renderer({ scene });
  const inputs = { series, width: 400, height: 200, layout: { cuts, colourMap } };
  renderer.update(inputs);
  const disposed = [];
  function track(mesh) {
    for (const resource of [mesh.material, mesh.geometry]) {
      resource.addEventListener("dispose", () => disposed.push(resource));
    }
  }
  renderer.lines.forEach(track);
  track(renderer.cutLineMeshes.get("Section"));
  renderer.update(inputs);
  assert.equal(disposed.length, 4);
  renderer.lines.forEach(track);
  renderer.update({ series: [] });
  assert.equal(disposed.length, 10);
  assert.deepEqual(scene.children, [light]);
  renderer.update(inputs);
  renderer.lines.forEach(track);
  track(renderer.cutLineMeshes.get("Section"));
  renderer.destroy();
  renderer.destroy();
  assert.equal(disposed.length, 16);
  assert.equal(new Set(disposed).size, disposed.length);
  assert.deepEqual(scene.children, [light]);
});

function mountLines(filter, options) {
  const plot = new LineSeriesGL.Component(options);
  plot.sharedStateByAncestorId = { context: { state: { filters: [filter] } } };
  Object.defineProperty(plot, "element", { value: { clientWidth: 400, clientHeight: 200 } });
  plot.overlay = select(null);
  plot.controls = { target: new THREE.Vector3(), dispose() {} };
  plot.requestUpdate = () => plot.updateContent();
  plot.initBindings();
  plot.updateContent();
  return plot;
}

test("linked profiles preserve colour order while a layout filter only highlights", () => {
  const filter = {
    id: "cases",
    categoricalUniqueValues: {},
    itemIdsInFilter: new Observable({ state: { itemIds: ["1"] } }),
    highlightItemIds: new Observable({ state: { itemIds: [] } }),
  };
  const linked = mountLines(filter, {
    data: { series, filterId: "cases" }, layout: { colourMap, cuts, panZoom: false },
  });
  const hover = mountLines(filter, {
    data: { series }, layout: { colourMap, filterId: "cases" },
  });
  const colour = line => line.material.color.getHexString();
  assert.equal(linked.controls.enabled, false);
  assert.equal(linked.lineRenderer.lines.length, 1);
  assert.equal(colour(linked.lineRenderer.lines[0]), "789abc");
  assert.equal(hover.lineRenderer.lines.length, 2);
  filter.highlightItemIds.state = { itemIds: [1] };
  assert.deepEqual(hover.lineRenderer.lines.map(colour), ["123456", "d3d3d3"]);
  filter.itemIdsInFilter.state = { itemIds: [] };
  assert.equal(linked.lineRenderer.lines.length, 0);
  assert.equal(linked.lineRenderer.cutLineMeshes.size, 0);
  assert.equal(hover.lineRenderer.lines.length, 2);
  filter.itemIdsInFilter.state = { itemIds: ["1", 1] };
  assert.deepEqual(linked.lineRenderer.lines.map(colour), ["123456", "d3d3d3"]);
  assert.equal(linked.lineRenderer.cutLineMeshes.size, 1);
  filter.highlightItemIds.state = { itemIds: [] };
  assert.deepEqual(linked.lineRenderer.lines.map(colour), ["123456", "789abc"]);
  assert.equal(linked.data.series, series);
  linked.remove();
  hover.remove();
  assert.equal(filter.itemIdsInFilter.observers.length, 0);
  assert.equal(filter.highlightItemIds.observers.length, 0);
});
