// Reassemble a mesh whose geometry is shared across value snapshots.
//
// triMeshFromComponents joins vertex, index and value bytes in TM3 order.

const fixedBuffers = new WeakMap();

async function readFixedBuffer(part) {
  if (part.data) {
    return part.data;
  }

  // Keep downloaded buffers out of the saved board description.
  const url = part.url;
  const cached = fixedBuffers.get(part);
  if (cached && cached.url === url) {
    return cached.buffer;
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }
  const buffer = await response.arrayBuffer();
  fixedBuffers.set(part, { url, buffer });
  return buffer;
}

async function triMeshFromComponents(rawData, config) {
  const vertices = config?.fixedData?.find((part) => part.name === "vertices");
  const indices = config?.fixedData?.find((part) => part.name === "indices");
  if (!vertices || !indices) {
    throw new Error("triMeshFromComponents requires vertices and indices in fixedData");
  }

  const vertexBytes = new Uint8Array(await readFixedBuffer(vertices));
  const indexBytes = new Uint8Array(await readFixedBuffer(indices));
  const valueBytes = new Uint8Array(rawData);

  // Copy the pieces byte for byte to preserve the original TM3 offsets.
  const valuesOffset = vertexBytes.byteLength + indexBytes.byteLength;
  const combined = new Uint8Array(valuesOffset + valueBytes.byteLength);
  combined.set(vertexBytes);
  combined.set(indexBytes, vertexBytes.byteLength);
  combined.set(valueBytes, valuesOffset);
  return combined.buffer;
}

export { triMeshFromComponents };
