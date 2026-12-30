// Put one parsed glTF model in a scene supplied by the host.
//
// GLTFRenderer takes ownership of the model and its resources. The host owns
// loading, controls, lighting and drawing. It can call frameGLTF for an initial
// camera position and disposeGLTF to discard a superseded load.

import * as THREE from "three";
import { shadeGltfMesh } from "./shadeGltfMesh.js";

export class GLTFRenderer {
  constructor({ scene }) {
    this.scene = scene;
    this.modelRoot = null;
    this.scenes = null;
    this.importedMaterials = new Set();
  }

  /** Pass a fresh loader result for each view, or null to clear the model. */
  update({ gltf }) {
    if (!this.scene) {
      return;
    }

    if (gltf && !gltf.scene) {
      disposeGLTF(gltf);
      throw new Error("The glTF model has no default scene.");
    }
    if (gltf?.scene === this.modelRoot) {
      return;
    }
    if (this.modelRoot) {
      this.scene.remove(this.modelRoot);
      disposeGLTF({ scene: this.modelRoot, scenes: this.scenes }, this.importedMaterials);
      this.importedMaterials.clear();
      this.modelRoot = null;
      this.scenes = null;
    }
    if (!gltf) {
      return;
    }

    // Keep the base-colour map when applying the board's Phong shading.
    // Multiple primitives and scenes can share the original material and maps.
    const replaceMaterial = (original, shaded) => {
      shaded.map = original.map ?? null;
      this.importedMaterials.add(original);
    };
    this.modelRoot = gltf.scene;
    this.scenes = gltf.scenes;
    this.modelRoot.traverse(node => shadeGltfMesh(node, replaceMaterial));
    this.scene.add(this.modelRoot);
  }

  destroy() {
    this.update({ gltf: null });
    this.scene = null;
  }
}

/** Release each owned resource once, including unused scenes and shared image data. */
export function disposeGLTF(gltf, importedMaterials = []) {
  const roots = new Set([gltf.scene, ...(gltf.scenes ?? [])]);
  const geometries = new Set();
  const materials = new Set(importedMaterials);
  const textures = new Set();
  const images = new Set();
  const skeletons = new Set();
  for (const root of roots) {
    root?.traverse(node => {
      if (node.geometry) {
        geometries.add(node.geometry);
      }
      if (node.skeleton) {
        skeletons.add(node.skeleton);
      }
      if (node.isInstancedMesh) {
        node.dispose();
      }
      if (Array.isArray(node.material)) {
        node.material.forEach(material => materials.add(material));
      } else if (node.material) {
        materials.add(node.material);
      }
    });
  }

  for (const material of materials) {
    if (!material) {
      continue;
    }
    for (const value of Object.values(material)) {
      if (value?.isTexture) {
        textures.add(value);
      }
    }
    material.dispose();
  }
  for (const texture of textures) {
    images.add(texture.source?.data);
    texture.dispose();
  }
  images.forEach(image => image?.close?.());
  geometries.forEach(geometry => geometry.dispose());
  skeletons.forEach(skeleton => skeleton.dispose());
}

/** Look at the model centre from the given direction, keeping the host's up vector. */
export function frameGLTF(camera, controls, modelRoot, direction = [0, 0, 1]) {
  if (!camera?.isPerspectiveCamera || !modelRoot) {
    return;
  }

  const box = new THREE.Box3().setFromObject(modelRoot);
  if (box.isEmpty()) {
    return;
  }
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const axis = new THREE.Vector3().fromArray(direction ?? [0, 0, 1]);
  if (!Number.isFinite(axis.lengthSq()) || axis.lengthSq() === 0) {
    axis.set(0, 0, 1);
  }
  axis.normalize();
  camera.position.copy(center).add(axis);
  camera.lookAt(center);

  // Keep the board's original framing for an ordinary front view. For oblique
  // views and narrow panels, also fit the closest face of the camera-space box.
  const longestSide = Math.max(size.x, size.y, size.z, 1e-6);
  const tanHalfFov = Math.tan(Math.PI * camera.getEffectiveFOV() / 360);
  const originalDistance = 1.5 * longestSide / (2 * tanHalfFov);
  const inverse = camera.quaternion.clone().invert();
  const rotation = new THREE.Matrix4().makeRotationFromQuaternion(inverse);
  box.translate(center.clone().negate()).applyMatrix4(rotation);
  const halfHeight = Math.max(box.max.y, box.max.x / camera.aspect);
  const distance = Math.max(
    originalDistance,
    box.max.z + halfHeight / tanHalfFov,
    box.max.z + 2 * camera.near,
  );

  camera.position.copy(center).addScaledVector(axis, distance);
  camera.updateProjectionMatrix();
  controls?.target.copy(center);
  controls?.update();
  camera.updateMatrixWorld();
}
