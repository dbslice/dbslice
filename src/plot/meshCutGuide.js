// Drag a cut on a planar mesh and preview its position while brushing.
//
// bindMeshCutDrag publishes dimension changes. previewMeshCut moves a simple
// guide while TriMesh3D decides when to evaluate the actual surface profile.

import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

function createGuide(type) {
  // Transform a unit circle or a unit segment along +Y without replacing GPU buffers.
  const positions = [];
  if (type === "r") {
    for (let i = 0; i <= 256; i++) {
      const angle = 2 * Math.PI * i / 256;
      positions.push(0, Math.cos(angle), Math.sin(angle));
    }
  } else {
    positions.push(0, 0, 0, 0, 1, 0);
  }
  const geometry = new LineGeometry().setPositions(positions);
  const material = new LineMaterial({
    color: 0x42d4f5,
    linewidth: 3,
    depthTest: false,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
  });
  const guide = new Line2(geometry, material);
  guide.renderOrder = 3;
  return guide;
}

export function previewMeshCut(plot, cut) {
  if (!plot.bounds || !plot.scene || !Number.isFinite(cut.value)) {
    return;
  }
  const { camera, bounds } = plot;
  const x = (bounds.min.x + bounds.max.x) / 2;
  let { min, max } = bounds;
  if (plot.twoD) {
    // With +Z up and an orthographic view along -X, Y and Z are depth independent.
    camera.updateMatrixWorld();
    min = new THREE.Vector3(-1, -1, -1).unproject(camera);
    max = new THREE.Vector3(1, 1, -1).unproject(camera);
  }

  if (!cut.guide) {
    cut.guide = createGuide(cut.type);
    plot.scene.add(cut.guide);
  }
  const { guide, value } = cut;
  guide.material.resolution.set(plot.plotAreaWidth, plot.plotAreaHeight);
  if (cut.type === "x") {
    guide.position.set(x, value, min.z);
    guide.rotation.x = Math.PI / 2;
    guide.scale.y = max.z - min.z;
  } else if (cut.type === "y") {
    guide.position.set(x, min.y, value);
    guide.scale.y = max.y - min.y;
  } else if (cut.type === "r") {
    guide.position.set(x, 0, 0);
    guide.scale.set(1, value, value);
  } else if (cut.type === "theta") {
    guide.position.set(x, 0, 0);
    guide.rotation.x = value;
    const y = Math.max(Math.abs(min.y), Math.abs(max.y));
    const z = Math.max(Math.abs(min.z), Math.abs(max.z));
    guide.scale.y = Math.hypot(y, z);
  }
}

export function clearMeshCutGuide(plot, cut) {
  if (cut.guide) {
    plot.scene?.remove(cut.guide);
    cut.guide.geometry.dispose();
    cut.guide.material.dispose();
    cut.guide = null;
  }
}

function pointerPosition(area, event) {
  const rect = area.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    return null;
  }
  const x = 2 * (event.clientX - rect.left) / rect.width - 1;
  const y = 1 - 2 * (event.clientY - rect.top) / rect.height;
  return new THREE.Vector3(x, y, -1);
}

function pickCut(plot, pointer) {
  // Widen the grab area by six CSS pixels on each side of the rendered segments.
  const picker = new THREE.Raycaster();
  picker.params.Line2 = { threshold: 12 };
  plot.camera.updateMatrixWorld();
  picker.setFromCamera(pointer, plot.camera);
  let nearest;
  let distance = Infinity;
  for (const cut of plot.cuts) {
    const line = plot.cutLineMeshes.get(cut.dimensionName);
    if (!line?.visible) {
      continue;
    }
    for (const hit of picker.intersectObject(line, false)) {
      const point = hit.pointOnLine.project(plot.camera);
      const dx = (point.x - pointer.x) * plot.plotAreaWidth / 2;
      const dy = (point.y - pointer.y) * plot.plotAreaHeight / 2;
      const separation = Math.hypot(dx, dy);
      if (separation < distance) {
        distance = separation;
        nearest = cut;
      }
    }
  }
  return nearest;
}

export function bindMeshCutDrag(plot) {
  const area = plot.plotAreaSel?.node?.();
  if (!area) {
    return () => {};
  }
  let drag;

  function publish({ cut, value }, brushing) {
    plot.contextEvents.dimensions.set.state = {
      name: cut.dimensionName,
      dimensionState: { value, brushing },
    };
  }

  function start(event) {
    const pan = event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey;
    if (drag || pan || !plot.twoD || !plot.bounds) {
      return;
    }
    const pointer = pointerPosition(area, event);
    const cut = pointer && pickCut(plot, pointer);
    if (!cut) {
      return;
    }
    // Claim only this pointer before OrbitControls sees the press.
    event.preventDefault();
    event.stopImmediatePropagation();
    area.setPointerCapture(event.pointerId);
    drag = { cut, pointerId: event.pointerId, value: cut.value };
    publish(drag, true);
  }

  function move(event) {
    if (drag?.pointerId !== event.pointerId || !plot.twoD || !plot.bounds) {
      return;
    }
    const pointer = pointerPosition(area, event);
    if (!pointer) {
      return;
    }
    const { y, z } = pointer.unproject(plot.camera);
    const type = drag.cut.type;
    if (type === "x") {
      drag.value = y;
    } else if (type === "y") {
      drag.value = z;
    } else if (type === "r") {
      drag.value = Math.hypot(y, z);
    } else if (type === "theta") {
      drag.value = Math.atan2(z, y);
    }
    publish(drag, true);
  }

  function end(event) {
    if (drag && drag.pointerId === event.pointerId) {
      const finished = drag;
      drag = null;
      publish(finished, false);
    }
  }

  const listeners = {
    pointerdown: start,
    pointermove: move,
    pointerup: end,
    pointercancel: end,
    lostpointercapture: end,
  };
  for (const [type, listener] of Object.entries(listeners)) {
    area.addEventListener(type, listener, true);
  }
  return () => {
    for (const [type, listener] of Object.entries(listeners)) {
      area.removeEventListener(type, listener, true);
    }
    if (drag) {
      if (area.hasPointerCapture(drag.pointerId)) {
        area.releasePointerCapture(drag.pointerId);
      }
      end(drag);
    }
  };
}
