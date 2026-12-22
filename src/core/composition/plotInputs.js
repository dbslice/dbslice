// Copy the declarative part of a plot across the board JSON boundary.
//
// savePlotInputs preserves inline ArrayBuffers, including TM3 surfaces and fixed pieces.
// loadPlotInputs restores them and lets plot constructors fill defaults on their own copy.

function encodeBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  // Keep each call below the argument limit. Only the last Base64 block may be padded.
  const blockSize = 3 * 8192;
  const blocks = [];
  for (let start = 0; start < bytes.length; start += blockSize) {
    const block = bytes.subarray(start, start + blockSize);
    blocks.push(btoa(String.fromCharCode(...block)));
  }
  return { $dbsliceArrayBuffer: blocks.join("") };
}

export function savePlotInputs(description) {
  const json = JSON.stringify(description, (key, value) => {
    if (value instanceof ArrayBuffer) {
      return encodeBuffer(value);
    }
    if (typeof value === "function") {
      // Silently dropping a callback could change the meaning of the data on reload.
      throw new TypeError(`Cannot save a function in ${description.type}.${key}. Use a named setting.`);
    }
    return value;
  });
  return JSON.parse(json);
}

export function loadPlotInputs(value) {
  if (Array.isArray(value)) {
    return value.map(loadPlotInputs);
  }
  // Direct JavaScript callers can also supply callbacks or ready-to-use buffers.
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    return value;
  }
  if (typeof value.$dbsliceArrayBuffer === "string" && Object.keys(value).length === 1) {
    const bytes = atob(value.$dbsliceArrayBuffer);
    return Uint8Array.from(bytes, (byte) => byte.charCodeAt(0)).buffer;
  }
  const entries = Object.entries(value).map(([key, input]) => [key, loadPlotInputs(input)]);
  return Object.fromEntries(entries);
}
