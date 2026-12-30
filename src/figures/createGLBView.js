// Host one interactive binary glTF model on a dedicated canvas.
//
// createGLBView takes local bytes, a sized container and an optional opening view.
// The board supplies its own camera, controls and shared canvas instead.

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFRenderer, disposeGLTF, frameGLTF } from "../renderers/GLTFRenderer.js";
import { validateGLB } from "./validateGLB.js";

export async function createGLBView(element, buffer, options = {}) {
  const { cameraDirection, cameraUp, label = "3D model", signal, onError } = options;
  signal?.throwIfAborted();
  // The portable subset is self-contained. Refuse any secondary loader request.
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(() => {
    throw new Error("External resources are unavailable in a GLB figure.");
  });
  const gltf = await new GLTFLoader(manager).parseAsync(validateGLB(buffer), "");
  if (signal?.aborted) {
    disposeGLTF(gltf);
    signal.throwIfAborted();
  }

  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const canvas = doc.createElement("canvas");
  canvas.setAttribute("aria-label", label);
  canvas.style.display = "block";
  canvas.style.width = "100%";
  canvas.style.height = "100%";

  // Match WebGLPlotBase's ambient and camera lights and the GLTFViewer frustum.
  const scene = new THREE.Scene();
  const model = new GLTFRenderer({ scene });
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1e7);
  scene.background = new THREE.Color(0xe0e0e0);
  scene.add(new THREE.AmbientLight(0xffffff, 0.35), camera);
  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.position.set(0, 0, 1);
  camera.add(light);
  camera.position.set(0, 0, 5);
  if (cameraUp) {
    camera.up.fromArray(cameraUp).normalize();
  }

  let renderer;
  let controls;
  let observer;
  let destroyed = false;
  let moved = false;
  let fitting = false;

  function draw() {
    if (!destroyed && !fitting) {
      renderer.render(scene, camera);
    }
  }

  function reset() {
    if (destroyed) {
      return;
    }
    moved = false;
    fitting = true;
    frameGLTF(camera, controls, model.modelRoot, cameraDirection);
    fitting = false;
    draw();
  }

  function resize() {
    const width = element.clientWidth;
    const height = element.clientHeight;
    if (destroyed || !width || !height) {
      return;
    }
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(win.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    if (moved) {
      draw();
    } else {
      reset();
    }
  }

  function change() {
    if (!fitting) {
      moved = true;
      draw();
    }
  }

  function contextLost(event) {
    event.preventDefault();
    destroy();
    onError?.(new Error("The WebGL context was lost. Reopen the figure to try again."));
  }

  function destroy() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    signal?.removeEventListener("abort", destroy);
    canvas.removeEventListener("webglcontextlost", contextLost);
    observer?.disconnect();
    controls?.removeEventListener("change", change);
    controls?.dispose();
    model.destroy();
    renderer?.dispose();
    if (renderer && !renderer.getContext().isContextLost()) {
      renderer.forceContextLoss();
    }
    canvas.remove();
  }

  try {
    model.update({ gltf });
    const context = canvas.getContext("webgl2", { antialias: true, alpha: true, stencil: true });
    if (!context) {
      throw new Error("WebGL 2 is unavailable in this view.");
    }
    renderer = new THREE.WebGLRenderer({ canvas, context, logarithmicDepthBuffer: true });
    element.append(canvas);
    controls = new OrbitControls(camera, canvas);
    controls.addEventListener("change", change);
    canvas.addEventListener("webglcontextlost", contextLost);
    signal?.addEventListener("abort", destroy, { once: true });
    observer = new win.ResizeObserver(resize);
    observer.observe(element);
    resize();
    return { canvas, camera, controls, model, reset, destroy };
  } catch (error) {
    destroy();
    throw error;
  }
}
