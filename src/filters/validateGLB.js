// Check the portable subset of binary glTF before a view passes it to a loader.
//
// validateGLB accepts a self-contained, static triangle scene. Limit decoded work
// as well as file size because multiple views and meshes may reuse the same bytes.

export const MAX_GLB_BYTES = 8 * 1024 * 1024;

function check(ok, message) {
  if (!ok) {
    throw new TypeError("Invalid GLB. " + message);
  }
}

function list(value, limit, name) {
  check(Array.isArray(value) && value.length <= limit, "Invalid or too many " + name + ".");
  return value;
}

function natural(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

function at(items, index, name) {
  check(natural(index) && items[index], "Invalid " + name + " index.");
  return items[index];
}

export function validateGLB(buffer) {
  check(buffer instanceof ArrayBuffer && buffer.byteLength >= 32, "Expected binary model data.");
  check(buffer.byteLength <= MAX_GLB_BYTES, "The model exceeds 8 MiB.");
  const file = new DataView(buffer);
  const word = offset => file.getUint32(offset, true);
  check(word(0) === 0x46546c67 && word(4) === 2 && word(8) === buffer.byteLength,
    "Expected a GLB 2.0 header with the correct file length.");

  const jsonLength = word(12);
  const binStart = 20 + jsonLength + 8;
  check(word(16) === 0x4e4f534a && jsonLength % 4 === 0 &&
    jsonLength <= 1024 * 1024 && binStart <= buffer.byteLength, "Invalid JSON chunk.");
  const binLength = word(binStart - 8);
  check(word(binStart - 4) === 0x004e4942 && binLength % 4 === 0 &&
    binStart + binLength === buffer.byteLength, "Expected one embedded binary chunk.");

  let model;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    model = JSON.parse(decoder.decode(new Uint8Array(buffer, 20, jsonLength)));
  } catch {
    throw new TypeError("Invalid GLB. Cannot read the model JSON.");
  }
  check(model?.asset?.version === "2.0", "Expected a glTF 2.0 asset.");
  checkFeatures(model);
  const size = list(model.buffers, 1, "buffers")[0]?.byteLength;
  check(natural(size) && size > 0 && binLength >= size && binLength - size <= 3,
    "The binary chunk does not match the declared buffer size.");
  const binary = new DataView(buffer, binStart, size);
  const attributes = readAccessors(model, binary);
  const meshes = checkMeshes(model, attributes);
  checkScene(model, meshes);
  return buffer;
}

// Even an undeclared extension on an individual object could activate a loader.
const unsupported = new Set([
  "uri", "images", "textures", "samplers", "extensions", "extensionsUsed", "extensionsRequired",
  "animations", "skins", "skin", "weights", "targets", "sparse", "cameras", "camera", "__proto__",
]);

function checkFeatures(value, depth = 0) {
  if (typeof value === "number") {
    check(Number.isFinite(value), "Non-finite model metadata.");
  }
  if (!value || typeof value !== "object") {
    return;
  }
  check(depth <= 32, "Model metadata is too deeply nested.");
  for (const [key, child] of Object.entries(value)) {
    check(!unsupported.has(key) && !key.endsWith("Texture"), "Unsupported feature " + key + ".");
    checkFeatures(child, depth + 1);
  }
}

const bytesByType = new Map([[5121, 1], [5123, 2], [5125, 4], [5126, 4]]);
const widths = new Map([["SCALAR", 1], ["VEC3", 3], ["VEC4", 4]]);

function readAccessors(model, binary) {
  let viewBytes = 0;
  for (const view of list(model.bufferViews, 1024, "buffer views")) {
    const start = view?.byteOffset ?? 0;
    check(view?.buffer === 0 && natural(start) && natural(view.byteLength) &&
      view.byteLength > 0 && start + view.byteLength <= binary.byteLength, "Invalid buffer view.");
    viewBytes += view.byteLength;
  }
  check(viewBytes <= 32 * 1024 * 1024, "Buffer views exceed 32 MiB.");

  let attributeBytes = 0;
  return list(model.accessors, 1024, "accessors").map(accessor => {
    const view = at(model.bufferViews, accessor?.bufferView, "buffer view");
    const { type, componentType, count, byteOffset = 0, normalized = false } = accessor;
    const width = widths.get(type);
    const index = type === "SCALAR";
    const float = componentType === 5126;
    const componentBytes = bytesByType.get(componentType);
    const validAccessor = natural(count) && count > 0 && width && componentBytes &&
      typeof normalized === "boolean";
    check(validAccessor, "Invalid accessor.");

    const packed = componentBytes * width;
    const stride = view.byteStride ?? packed;
    const start = (view.byteOffset ?? 0) + byteOffset;
    const boundsError = "Invalid accessor bounds.";
    const aligned = natural(byteOffset) && byteOffset % componentBytes === 0 &&
      start % componentBytes === 0;
    check(aligned, boundsError);

    const validStride = natural(stride) && stride >= packed && stride <= 252 &&
      (index ? stride === packed : stride % 4 === 0);
    check(validStride, boundsError);

    // The last element needs only its packed bytes, without trailing stride padding.
    const endInView = byteOffset + (count - 1) * stride + packed;
    check(endInView <= view.byteLength, boundsError);

    attributeBytes += count * packed;
    check(attributeBytes <= 32 * 1024 * 1024, "Decoded attributes exceed 32 MiB.");

    let largest = 0;
    if (index) {
      check(!float && !normalized, "Expected integer triangle indices.");
      const read = { 1: "getUint8", 2: "getUint16", 4: "getUint32" }[componentBytes];
      for (let i = 0; i < count; i++) {
        largest = Math.max(largest, binary[read](start + i * stride, true));
      }
    } else if (float) {
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < packed; k += 4) {
          check(Number.isFinite(binary.getFloat32(start + i * stride + k, true)),
            "Non-finite vertex data.");
        }
      }
    }
    return { count, width, largest, float, normalized, componentType };
  });
}

function checkMeshes(model, accessors) {
  const materials = list(model.materials ?? [], 256, "materials");
  let primitives = 0;
  return list(model.meshes, 256, "meshes").map(mesh => {
    let vertices = 0;
    let triangles = 0;
    for (const part of list(mesh?.primitives, 256, "mesh primitives")) {
      check(++primitives <= 256 && (part?.mode ?? 4) === 4, "Expected up to 256 triangle meshes.");
      if (part?.material !== undefined) {
        at(materials, part.material, "material");
      }
      const position = at(accessors, part?.attributes?.POSITION, "position accessor");
      vertices += position.count;
      for (const [name, id] of Object.entries(part.attributes)) {
        const field = at(accessors, id, "attribute");
        const colour = name === "COLOR_0";
        const shape = field.width === 3 || (colour && field.width === 4);
        const float = field.float && !field.normalized;
        const packedColour = colour && field.normalized && [5121, 5123].includes(field.componentType);
        check(["POSITION", "NORMAL", "COLOR_0"].includes(name) &&
          shape && (float || packedColour) && field.count === position.count,
          "Invalid vertex attribute " + name + ".");
      }
      let count = position.count;
      if (part.indices !== undefined) {
        const indices = at(accessors, part.indices, "index accessor");
        check(indices.width === 1 && indices.largest < count, "Invalid triangle index.");
        count = indices.count;
      }
      check(count % 3 === 0, "Incomplete triangle.");
      triangles += count / 3;
    }
    check(vertices > 0, "Empty mesh.");
    return { vertices, triangles, primitives: mesh.primitives.length };
  });
}

function checkScene(model, meshes) {
  const scene = list(model.scenes, 1, "scenes")[0];
  const nodes = list(model.nodes, 1024, "scene nodes");
  const seen = new Set();
  let triangles = 0;
  let vertices = 0;
  let draws = 0;

  function visit(id, depth) {
    const node = at(nodes, id, "scene node");
    check(!seen.has(id) && depth <= 64, "Repeated or deeply nested scene node.");
    seen.add(id);
    for (const [key, size] of [["translation", 3], ["scale", 3], ["rotation", 4], ["matrix", 16]]) {
      const vector = node[key];
      if (vector !== undefined) {
        check(Array.isArray(vector) && vector.length === size && vector.every(Number.isFinite),
          "Invalid node " + key + ".");
      }
    }
    if (node.mesh !== undefined) {
      const mesh = at(meshes, node.mesh, "mesh");
      vertices += mesh.vertices;
      triangles += mesh.triangles;
      draws += mesh.primitives;
      check(vertices <= 500000 && triangles <= 1000000 && draws <= 1024,
        "Too much geometry in the scene.");
    }
    for (const child of list(node.children ?? [], 1024, "children")) {
      visit(child, depth + 1);
    }
  }

  check((model.scene ?? 0) === 0, "Invalid default scene.");
  for (const id of list(scene?.nodes, 1024, "scene roots")) {
    visit(id, 0);
  }
  check(vertices && seen.size === nodes.length, "Expected one scene containing all model nodes.");
}
