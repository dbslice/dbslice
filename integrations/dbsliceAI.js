// Open the scalar metadata, JSON profiles and GLB models of a dbsliceAI study.
//
// readStudy returns a session dataset and a reader for its declared assets.
// The host controls access to the study directory. Plots use ordinary sources.

function checkPath(path) {
  if (typeof path !== "string" || /[\\:%?#\x00-\x1f]/.test(path) ||
      path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new TypeError(`Expected a path inside the study directory. Received "${path}".`);
  }
}

function json(value) {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    value = new TextDecoder().decode(value);
  }
  return typeof value === "string" ? JSON.parse(value) : value;
}

// Keep the label for tooltips. Only complete scalar columns can be filter dimensions.
function metadata(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    throw new TypeError("Expected a non-empty study items array.");
  }
  const ids = new Set();
  const items = rows.map(row => {
    const id = row?.itemId;
    if (typeof id !== "string" || !id.trim() || ids.has(id)) {
      throw new TypeError(`Invalid or duplicate study itemId "${id}".`);
    }
    ids.add(id);
    const item = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === "embeddings" || key.startsWith("_")) {
        continue;
      }
      if (typeof value === "string" || Number.isFinite(value)) {
        item[key] = value;
      }
    }
    return item;
  });

  const continuousProperties = [];
  const categoricalProperties = [];
  for (const key of Object.keys(items[0])) {
    if (key === "itemId" || key === "label") {
      continue;
    }
    if (items.every(item => Number.isFinite(item[key]))) {
      continuousProperties.push(key);
    } else if (items.every(item => typeof item[key] === "string")) {
      categoricalProperties.push(key);
    }
  }
  return { items, continuousProperties, categoricalProperties };
}

export async function readStudy({ id, readAsset, signal }) {
  signal?.throwIfAborted();
  const config = json(await readAsset("config/config.json", signal));
  signal?.throwIfAborted();
  if (!Array.isArray(config?.extracts)) {
    throw new TypeError("Expected an extracts array in config/config.json.");
  }
  const url = config.metaData?.path;
  checkPath(url);
  const table = json(await readAsset(url, signal));
  signal?.throwIfAborted();
  const { items, continuousProperties, categoricalProperties } = metadata(table?.items);

  const sources = [];
  const assets = new Map();
  const ids = new Set();
  for (const extract of config.extracts) {
    const { extractId, type, format, path } = extract;
    if (typeof extractId !== "string" || !extractId.trim() || ids.has(extractId)) {
      throw new TypeError(`Invalid or duplicate extractId "${extractId}".`);
    }
    ids.add(extractId);
    const line = type === "line" && (format ?? "json") === "json";
    const model = type === "glb" && (format ?? "glb") === "glb";
    if (!line && !model) {
      continue;
    }
    checkPath(path);
    if (!path.includes("${itemId}") || path.replaceAll("${itemId}", "").includes("${")) {
      throw new TypeError(`Expected a per-case path for extract "${extractId}".`);
    }
    sources.push({ id: extractId, type: line ? "lineSeries" : "gltf", urlTemplate: path });

    // Source encodes IDs for URLs. The host reads literal filenames in the study.
    for (const { itemId } of items) {
      const file = path.replaceAll("${itemId}", () => itemId);
      checkPath(file);
      const request = path.replaceAll("${itemId}", () => encodeURIComponent(itemId));
      assets.set(request, { file, type });
    }
  }

  async function readStudyAsset(path, requestSignal) {
    requestSignal?.throwIfAborted();
    if (path === url) {
      return { items };
    }
    const asset = assets.get(path);
    if (!asset) {
      throw new TypeError(`Unknown study asset "${path}".`);
    }
    const value = await readAsset(asset.file, requestSignal);
    requestSignal?.throwIfAborted();
    if (asset.type === "glb") {
      return value;
    }
    const line = json(value);
    const points = Array.isArray(line) ? line : line?.data;
    if (!Array.isArray(points)) {
      throw new TypeError(`Expected a profile point array in "${path}".`);
    }
    return points;
  }

  const dataset = { id, url, continuousProperties, categoricalProperties, sources };
  return { config, dataset, readAsset: readStudyAsset };
}
