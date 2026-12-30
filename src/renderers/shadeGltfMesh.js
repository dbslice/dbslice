// Apply the same lighting to whole glTF models and individual tiles.
//
// shadeGltfMesh replaces the imported materials on one mesh and supplies missing normals.

import * as THREE from "three";

export function shadeGltfMesh(node, onReplace) {
  if (!node.isMesh || !node.material) {
    return;
  }

  const materials = Array.isArray(node.material) ? node.material : [node.material];
  const shadedMaterials = materials.map((material) => {
    if (!material) {
      return material;
    }

    const hasVertexColors = !!material.vertexColors;
    const baseColor = material.color ? material.color.clone() : new THREE.Color(0.8, 0.8, 0.8);
    const specularColor = baseColor.clone().lerp(new THREE.Color(1, 1, 1), 0.5);
    const phong = new THREE.MeshPhongMaterial({
      color: baseColor,
      vertexColors: hasVertexColors,
      side: THREE.DoubleSide,
      shininess: 60,
      specular: specularColor,
    });
    if (onReplace) {
      onReplace(material, phong);
    } else {
      material.dispose?.();
    }
    return phong;
  });
  node.material = Array.isArray(node.material) ? shadedMaterials : shadedMaterials[0];

  const geometry = node.geometry;
  if (geometry && !geometry.attributes?.normal) {
    geometry.computeVertexNormals?.();
  }
}
