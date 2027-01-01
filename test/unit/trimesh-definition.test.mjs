// Exercise the TriMesh3D declaration, binary reader and scene without a canvas.
//
// Use the same plane and stack as the browser tests for interactive cuts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import * as TriMesh3D from "../../src/plot/TriMesh3D.js";
import { validatePlot } from "../../src/plot/validatePlot.js";

function readAsset(name = "f_plane_xmid") {
  return new Uint8Array(readFileSync(`test/data/item_00/${name}.tm3`)).buffer;
}

test("a TM3 declaration names an asset and shared cuts without supplying host code", () => {
  assert.equal(TriMesh3D.type, "TriMesh3D");
  assert.equal(TriMesh3D.Component.componentType, TriMesh3D.type);
  assert.equal(TriMesh3D.surface, "webgl");
  const data = { url: "assets/plane.tm3", itemId: 0 };
  const layout = {
    filterId: "cases",
    vScale: [0.5, 1],
    showColorBar: true,
    cuts: [{ type: "r", dimensionName: "radius", value: 0, dataStoreName: "profile" }],
  };
  const inputs = { data, layout, state: {} };
  const before = structuredClone(inputs);
  assert.equal(validatePlot(TriMesh3D, inputs), inputs);
  assert.deepEqual(inputs, before);
  for (const invalid of [
    { data: { url: " " } },
    { data: readAsset() },
    { data, fetchData: { url: "secret" } },
    { data, layout: { colourMap: "callback" } },
    { data, layout: { vScale: [1] } },
    { data, layout: { cuts: [{ type: "z" }] } },
    { data, layout: { cuts: [{}, { dimensionName: "dim1" }] } },
    { data, state: { camera: {} } },
  ]) {
    assert.throws(() => validatePlot(TriMesh3D, invalid), TypeError);
  }
});

test("readTM3 checks indices, coordinates, samples and file length before mounting", () => {
  const data = readAsset();
  const { offsets } = TriMesh3D.readTM3(data);
  const { indicesOffset, verticesOffset, nVerts, values } = offsets[0][0];
  const invalid = data.slice(0);
  new DataView(invalid).setUint32(indicesOffset, nVerts, true);
  assert.throws(() => TriMesh3D.readTM3(invalid), /triangle index/);
  for (const offset of [verticesOffset, values[0].offset]) {
    const bad = data.slice(0);
    new DataView(bad).setFloat32(offset, NaN, true);
    assert.throws(() => TriMesh3D.readTM3(bad), /non-finite/);
  }
  const padded = new Uint8Array(data.byteLength + 4);
  padded.set(new Uint8Array(data));
  assert.throws(() => TriMesh3D.readTM3(padded.buffer), /trailing bytes/);
  assert.throws(() => TriMesh3D.readTM3(padded), /ArrayBuffer/);
  assert.throws(() => TriMesh3D.readTM3(new ArrayBuffer(0)), /file header/);
});

test("a standalone mesh keeps its cut on recolour and releases only its own resources", t => {
  const scene = new THREE.Scene();
  const light = new THREE.AmbientLight();
  scene.add(light);
  const renderer = new TriMesh3D.Renderer({ scene });
  const data = readAsset();
  const layout = { vScale: [0, 1] };
  renderer.update({ data, layout });
  const [plane] = renderer.meshes;
  const [surface] = renderer.surfaces;
  assert.equal(plane.geometry.attributes.position.array.buffer, data);
  assert.equal(plane.geometry.index.array, surface.indices);
  assert.equal(plane.geometry.attributes.uv.array[0], surface.values[0]);
  assert.equal(plane.material.isMeshBasicMaterial, true);
  assert.equal(plane.material.map, renderer.textureLUT);
  assert.deepEqual(renderer.bounds.getCenter(new THREE.Vector3()).toArray(), [0.5, 0.5, 0.5]);

  renderer.updateCutLines({ dimensionName: "y" }, [0.5, 0, 0, 0.5, 1, 0], 320, 240);
  const line = renderer.cutLineMeshes.get("y");
  const disposed = t.mock.fn();
  const resources = [plane.geometry, plane.material, renderer.textureLUT, line.geometry, line.material];
  for (const resource of resources) {
    resource.addEventListener("dispose", disposed);
  }
  renderer.update({ data, layout });
  assert.throws(() => renderer.update({ data: data.slice(0, -4) }), /incomplete/);
  assert.deepEqual(scene.children, [light, plane, line]);
  assert.equal(disposed.mock.callCount(), 0);

  layout.vScale[1] = 2;
  renderer.update({ data, layout });
  assert.equal(renderer.meshes[0].geometry.attributes.uv.array[0], surface.values[0] / 2);
  assert.equal(renderer.cutLineMeshes.get("y"), line);
  assert.equal(disposed.mock.callCount(), 3);

  renderer.update({ data: readAsset("f_planes_all_x") });
  assert.equal(disposed.mock.callCount(), 5);
  assert.equal(renderer.cutLineMeshes.size, 0);
  assert.equal(renderer.meshes.length, 3);
  assert.deepEqual(renderer.bounds.getSize(new THREE.Vector3()).toArray(), [1, 1, 1]);
  renderer.textureLUT.addEventListener("dispose", disposed);
  renderer.update({ data: null });
  assert.equal(disposed.mock.callCount(), 6);
  assert.equal(renderer.bounds, null);
  assert.deepEqual(scene.children, [light]);

  renderer.update({ data });
  renderer.textureLUT.addEventListener("dispose", disposed);
  renderer.destroy();
  renderer.destroy();
  renderer.update({ data });
  assert.equal(disposed.mock.callCount(), 7);
  assert.deepEqual(scene.children, [light]);
});

test("changing station preserves planar controls and resets to the new section centre", () => {
  const component = new TriMesh3D.Component();
  Object.defineProperties(component, {
    plotAreaWidth: { value: 300 },
    plotAreaHeight: { value: 200 },
  });
  component.ensureControls = () => {};
  component.initBindings();
  component.data = readAsset();
  component.updateContent();
  const camera = component.camera;
  const controls = new OrbitControls(camera);
  component.controls = controls;
  controls.target.fromArray(component.getCameraSpec().lookAt);
  component.configureControls(controls);
  camera.zoom = 3;
  camera.position.y += 0.25;
  controls.target.y += 0.25;

  const replacement = readAsset();
  const { vertices } = TriMesh3D.readTM3(replacement).getSurface(0, 0);
  for (let i = 0; i < vertices.length; i += 3) {
    vertices[i] = 100;
  }
  component.data = replacement;
  component.updateContent();
  assert.equal(component.camera, camera);
  assert.equal(component.controls, controls);
  assert.equal(camera.zoom, 3);
  assert.deepEqual(controls.target.toArray(), [100, 0.75, 0.5]);
  assert.ok(Math.abs(controls.target.clone().project(camera).z) < 1);
  component.resetView();
  assert.equal(camera.zoom, 1);
  assert.ok(controls.target.distanceTo(new THREE.Vector3(100, 0.5, 0.5)) < 1e-10);
  component.controls = null;
  component.remove();
});

test("resetting a planar mesh restores the section centre and the original zoom", () => {
  const component = new TriMesh3D.Component();
  component.initBindings();
  component.meshRenderer.update({ data: readAsset() });
  const spec = component.getCameraSpec();
  assert.equal(spec.type, "ortho");
  const camera = new THREE.OrthographicCamera();
  camera.position.fromArray(spec.position);
  camera.up.fromArray(spec.up);
  const controls = new OrbitControls(camera);
  controls.target.fromArray(spec.lookAt);
  component.controls = controls;
  component.configureControls(controls);
  assert.equal(controls.enableRotate, false);
  controls.target.set(1, 2, 3);
  camera.zoom = 4;
  component.resetView();
  assert.equal(camera.zoom, 1);
  assert.deepEqual(controls.target.toArray(), [0.5, 0.5, 0.5]);
  component.controls = null;
  component.remove();
});
