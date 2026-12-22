// Remove a surface or line with its own geometry and materials.
//
// disposeMesh leaves shared textures, such as the TM3 colour map, to the owning plot.

export function disposeMesh(scene, mesh) {
  mesh.geometry?.dispose?.();
  if (Array.isArray(mesh.material)) {
    mesh.material.forEach((material) => material?.dispose?.());
  } else {
    mesh.material?.dispose?.();
  }
  scene.remove(mesh);
}
