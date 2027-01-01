// Exercise parsed glTF models without a board, DOM or WebGL context.
//
// Count disposal events on shared resources, then project model corners to check
// camera framing in both landscape and portrait plots.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { GLTFRenderer, disposeGLTF, frameGLTF } from "dbslice/webgl";
import { Component } from "dbslice/plot/GLTFViewer.js";

function trackDisposals(t, resources) {
  return resources.map(resource => {
    const listener = t.mock.fn();
    resource.addEventListener("dispose", listener);
    return listener.mock;
  });
}

test("mount, replace and clear a model while keeping the host scene and lights", t => {
  const scene = new THREE.Scene();
  const light = new THREE.AmbientLight();
  scene.add(light);
  const renderer = new GLTFRenderer({ scene });
  const geometry = new THREE.BoxGeometry();
  geometry.deleteAttribute("normal");
  const material = new THREE.MeshStandardMaterial({ color: 0xaabbcc, vertexColors: true });
  const model = new THREE.Mesh(geometry, material);
  const gltf = { scene: model };
  renderer.update({ gltf });
  const shaded = model.material;
  assert.equal(renderer.modelRoot, model);
  assert.equal(shaded.isMeshPhongMaterial, true);
  assert.equal(shaded.side, THREE.DoubleSide);
  assert.equal(shaded.vertexColors, true);
  assert.equal(shaded.color.getHex(), 0xaabbcc);
  assert.equal(geometry.attributes.normal.count, geometry.attributes.position.count);
  const disposed = trackDisposals(t, [geometry, material, shaded]);

  renderer.update({ gltf });
  assert.equal(model.material, shaded);
  const invalid = new THREE.Mesh(new THREE.BoxGeometry());
  const [released] = trackDisposals(t, [invalid.geometry]);
  assert.throws(() => renderer.update({ gltf: { scenes: [invalid] } }), /default scene/);
  assert.equal(released.callCount(), 1);
  assert.deepEqual(disposed.map(mock => mock.callCount()), [0, 0, 0]);
  assert.deepEqual(scene.children, [light, model]);

  const other = new THREE.Mesh(new THREE.BoxGeometry());
  const [removed] = trackDisposals(t, [other.geometry]);
  renderer.update({ gltf: { scene: other } });
  assert.deepEqual(scene.children, [light, other]);
  assert.deepEqual(disposed.map(mock => mock.callCount()), [1, 1, 1]);

  renderer.update({ gltf: null });
  assert.equal(renderer.modelRoot, null);
  assert.equal(removed.callCount(), 1);
  renderer.destroy();
  renderer.destroy();
  assert.equal(removed.callCount(), 1);
  assert.deepEqual(scene.children, [light]);
});

for (const stale of [false, true]) {
  const action = stale ? "discarding a late load" : "closing a viewer";
  test(action + " releases shared geometry, materials, textures and images once", t => {
    const image = { close: t.mock.fn() };
    const texture = new THREE.Texture(image);
    const normal = new THREE.Texture(image);
    const base = new THREE.MeshStandardMaterial({ map: texture, normalMap: normal });
    const extra = new THREE.MeshStandardMaterial({ map: texture });
    const geometry = new THREE.BoxGeometry();
    const scene = new THREE.Group();
    const mesh = new THREE.Mesh(geometry, [base, extra]);
    scene.add(mesh, new THREE.Mesh(geometry, base));
    const unused = new THREE.Mesh(new THREE.BoxGeometry(), extra);
    const gltf = { scene, scenes: [scene, unused] };
    const resources = [texture, normal, geometry, base, extra, unused.geometry];
    const disposed = trackDisposals(t, resources);

    if (stale) {
      disposeGLTF(gltf);
    } else {
      const renderer = new GLTFRenderer({ scene: new THREE.Scene() });
      renderer.update({ gltf });
      assert.equal(mesh.material[0].map, texture);
      assert.equal(image.close.mock.callCount(), 0);
      renderer.destroy();
      renderer.destroy();
    }
    for (const mock of disposed) {
      assert.equal(mock.callCount(), 1);
    }
    assert.equal(image.close.mock.callCount(), 1);
  });
}

test("model changes keep a manual view until reset fits the latest model", async () => {
  const viewer = new Component();
  viewer.scene = new THREE.Scene();
  viewer.camera = new THREE.PerspectiveCamera(45, 2);
  const target = new THREE.Vector3();
  viewer.controls = { target, update: () => viewer.onControlsChange() };
  viewer.loader.loadAsync = async url => {
    const scene = new THREE.Mesh(new THREE.BoxGeometry());
    scene.position.x = url === "first" ? 2 : 5;
    return { scene };
  };
  viewer.data = { url: "first" };
  await viewer.updateContent();
  assert.equal(target.x, 2);
  viewer.camera.position.set(3, 2, 4);
  viewer.onControlsChange();
  viewer.data = { url: "second" };
  await viewer.updateContent();
  assert.deepEqual(viewer.camera.position.toArray(), [3, 2, 4]);
  assert.equal(target.x, 2);
  viewer.resetView();
  assert.equal(target.x, 5);
  assert.equal(viewer.camera.position.x, 5);
  viewer.controls = null;
  viewer.remove();
});

test("the default view retains the board's original +Z framing", () => {
  const camera = new THREE.PerspectiveCamera(45, 2);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 1));
  mesh.position.set(8, 5, 2);
  frameGLTF(camera, null, mesh);
  const expectedDistance = 1.5 * 4 / (2 * Math.tan(Math.PI / 8));
  const expectedPosition = new THREE.Vector3(8, 5, 2 + expectedDistance);
  assert.ok(camera.position.distanceTo(expectedPosition) < 1e-10);
});

test("oblique Z-up views keep all model corners visible in narrow and wide plots", t => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(3, 8, 2));
  mesh.position.set(8, 5, 2);
  for (const aspect of [0.25, 2]) {
    const camera = new THREE.PerspectiveCamera(45, aspect);
    camera.up.set(0, 0, 1);
    const controls = { target: new THREE.Vector3(), update: t.mock.fn() };
    const direction = [-1, 0.5, 0.5];
    frameGLTF(camera, controls, mesh, direction);
    assert.equal(controls.update.mock.callCount(), 1);
    assert.deepEqual(controls.target.toArray(), mesh.position.toArray());
    assert.deepEqual(camera.up.toArray(), [0, 0, 1]);
    const offset = camera.position.clone().sub(mesh.position).normalize();
    assert.ok(offset.distanceTo(new THREE.Vector3(...direction).normalize()) < 1e-10);
    const positions = mesh.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const vertex = new THREE.Vector3().fromBufferAttribute(positions, i);
      mesh.localToWorld(vertex);
      const projected = vertex.project(camera);
      for (const coordinate of projected.toArray()) {
        assert.ok(Math.abs(coordinate) <= 1 + 1e-10);
      }
    }
  }
});
