// Read one embedded figure independently of the editor, board and drawing surface.
//
// readFigure parses the JSON inside a fence. validateFigure checks the same
// format for an already parsed object. The host owns document-wide ID checks.

export function readFigure(text) {
  if (typeof text !== "string") {
    throw new TypeError("Expected figure JSON as text.");
  }
  return validateFigure(JSON.parse(text));
}

export function validateFigure(figure) {
  fields(figure, "figure", ["version", "id", "type", "data", "layout", "state"]);
  const { version, id, type, data, layout = {}, state = {} } = figure;
  if (version !== 1) {
    throw new TypeError("Expected figure version 1.");
  }
  if (!hasText(id)) {
    throw new TypeError("Expected a nonblank figure id.");
  }

  switch (type) {
    case "MetaDataHistogram":
      checkLayout(layout, axes);
      checkHistogram(data, state);
      break;
    case "MetaDataScatter":
      checkLayout(layout, curves);
      fields(state, "state", []);
      checkScatter(data, layout);
      break;
    case "MetaDataBarChart":
      checkLayout(layout, bars);
      checkCategories(data, state);
      break;
    case "MetaDataRankCorrBarChart":
      checkLayout(layout, bars);
      fields(state, "state", []);
      checkRanks(data);
      break;
    case "LineSeries":
      checkLayout(layout, lines);
      fields(state, "state", []);
      checkSeries(data, layout);
      break;
    case "GLTFViewer":
      fields(state, "state", []);
      checkModel(data, layout);
      break;
    default:
      if (hasText(type)) {
        throw new TypeError(`Unsupported figure type ${JSON.stringify(type)}.`);
      }
      throw new TypeError("Unsupported figure type.");
  }
  return figure;
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

// Keep file access in the host. A note can request a named GLB attachment
// under its own assets directory, never a network URL or an arbitrary path.
function checkModel(data, layout) {
  fields(data, "data", ["url", "itemId"]);
  const attachment = /^\.\/assets\/[a-zA-Z0-9][a-zA-Z0-9._ -]*\.[gG][lL][bB]$/;
  if (typeof data.url !== "string" || !attachment.test(data.url)) {
    throw new TypeError("Expected a local GLB path such as ./assets/model.glb at data.url.");
  }
  if (data.itemId !== undefined && !Number.isSafeInteger(data.itemId) && !hasText(data.itemId)) {
    throw new TypeError("Expected a nonblank string or safe integer at data.itemId.");
  }
  checkLayout(layout, { title: text, cameraDirection: vector, cameraUp: vector });
  const [x, y, z] = layout.cameraDirection ?? [0, 0, 1];
  const [u, v, w] = layout.cameraUp ?? [0, 1, 0];
  if (Math.hypot(y * w - z * v, z * u - x * w, x * v - y * u) === 0) {
    throw new TypeError("The camera direction and up vector must not be parallel.");
  }
}

function vector(value) {
  if (!Array.isArray(value) || value.length !== 3 || ![...value].every(Number.isFinite)) {
    return false;
  }
  const lengthSquared = value[0] ** 2 + value[1] ** 2 + value[2] ** 2;
  return Number.isFinite(lengthSquared) && lengthSquared > 0;
}

function fields(value, path, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`Expected an object at ${path}.`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`Expected a plain JSON object at ${path}.`);
  }
  for (const name of Reflect.ownKeys(value)) {
    if (typeof name !== "string" || !allowed.includes(name)) {
      throw new TypeError(`Unknown field ${path}.${String(name)}.`);
    }
    // validateFigure also accepts objects from application code. A getter
    // should never run in place of a measurement or a display option.
    const field = Object.getOwnPropertyDescriptor(value, name);
    if (!field.enumerable || field.value === undefined) {
      throw new TypeError(`Expected a JSON value at ${path}.${name}.`);
    }
  }
}

function property(value, path) {
  if (!hasText(value) || value === "itemId") {
    throw new TypeError(`Expected a property name other than itemId at ${path}.`);
  }
}

function nonemptyArray(value, path) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(`Expected a nonempty array at ${path}.`);
  }
}

function cases(rows, path, columns) {
  nonemptyArray(rows, path);
  const ids = new Set();
  const names = ["itemId", ...columns];
  for (const [i, row] of rows.entries()) {
    fields(row, `${path}[${i}]`, names);
    const id = row.itemId;
    if (!Number.isSafeInteger(id) && !hasText(id)) {
      throw new TypeError(`Expected a nonblank string or safe integer at ${path}[${i}].itemId.`);
    }
    if (ids.has(id)) {
      throw new TypeError(`Duplicate itemId ${JSON.stringify(id)} at ${path}[${i}].`);
    }
    ids.add(id);
  }
}

function measurements(row, path, names) {
  for (const key of names) {
    if (!Object.hasOwn(row, key) || !Number.isFinite(row[key])) {
      throw new TypeError(`Expected a finite number at ${path}.${key}.`);
    }
  }
}

function category(value, path, layout) {
  if (Number.isFinite(value)) {
    return;
  }
  if (typeof value !== "string") {
    throw new TypeError(`Expected a string or finite number at ${path}.`);
  }
  if (layout?.legendFormat) {
    throw new TypeError(`layout.legendFormat requires a numeric key at ${path}.`);
  }
}

function checkHistogram(data, state) {
  fields(data, "data", ["property", "items"]);
  property(data.property, "data.property");
  const columns = [data.property];
  cases(data.items, "data.items", columns);
  for (const [i, row] of data.items.entries()) {
    measurements(row, `data.items[${i}]`, columns);
  }

  fields(state, "state", ["range"]);
  const { range = [] } = state;
  if (!Array.isArray(range) || (range.length !== 0 && (!pair(range) || range[0] > range[1]))) {
    throw new TypeError("Expected [] or two ordered finite endpoints at state.range.");
  }
}

function checkScatter(data, layout) {
  fields(data, "data", ["xProperty", "yProperty", "cProperty", "items"]);
  const { xProperty, yProperty, cProperty, items } = data;
  property(xProperty, "data.xProperty");
  property(yProperty, "data.yProperty");
  const coordinates = [xProperty, yProperty];
  const columns = [...coordinates, "label"];
  if (cProperty !== undefined) {
    property(cProperty, "data.cProperty");
    columns.push(cProperty);
  }

  cases(items, "data.items", columns);
  for (const [i, row] of items.entries()) {
    const path = `data.items[${i}]`;
    measurements(row, path, coordinates);
    if (cProperty !== undefined) {
      category(row[cProperty], path + "." + cProperty, layout);
    }
    if (row.label !== undefined && typeof row.label !== "string") {
      throw new TypeError(`Expected text at ${path}.label.`);
    }
  }
}

function checkCategories(data, state) {
  fields(data, "data", ["property", "items"]);
  property(data.property, "data.property");
  cases(data.items, "data.items", [data.property]);
  const categories = new Set();
  for (const [i, row] of data.items.entries()) {
    const key = row[data.property];
    category(key, `data.items[${i}].${data.property}`);
    categories.add(key);
  }

  fields(state, "state", ["selectedKeys"]);
  const { selectedKeys = [] } = state;
  if (!Array.isArray(selectedKeys)) {
    throw new TypeError("Expected an array at state.selectedKeys.");
  }
  const selected = new Set();
  for (const [i, key] of selectedKeys.entries()) {
    if (!categories.has(key) || selected.has(key)) {
      throw new TypeError(`Unknown or duplicate category at state.selectedKeys[${i}].`);
    }
    selected.add(key);
  }
}

function checkRanks(data) {
  fields(data, "data", ["inputProperties", "outputProperty", "items"]);
  const { inputProperties, outputProperty, items } = data;
  nonemptyArray(inputProperties, "data.inputProperties");
  property(outputProperty, "data.outputProperty");
  for (const [i, name] of inputProperties.entries()) {
    property(name, `data.inputProperties[${i}]`);
  }
  const columns = [...inputProperties, outputProperty];
  if (new Set(columns).size !== columns.length) {
    throw new TypeError("Rank correlation requires distinct input and output properties.");
  }
  cases(items, "data.items", columns);
  if (items.length < 2) {
    throw new TypeError("Rank correlation requires at least two cases.");
  }
  for (const [i, row] of items.entries()) {
    measurements(row, `data.items[${i}]`, columns);
  }
  for (const name of columns) {
    if (items.every(row => row[name] === items[0][name])) {
      throw new TypeError(`Rank correlation requires variation in ${name}.`);
    }
  }
}

function checkSeries(data, layout) {
  fields(data, "data", ["series"]);
  cases(data.series, "data.series", ["label", "cKey", "data"]);
  for (const [i, profile] of data.series.entries()) {
    const path = `data.series[${i}]`;
    if (profile.label !== undefined && typeof profile.label !== "string") {
      throw new TypeError(`Expected text at ${path}.label.`);
    }
    if (profile.cKey !== undefined) {
      category(profile.cKey, path + ".cKey", layout);
    }
    nonemptyArray(profile.data, path + ".data");
    for (const [j, point] of profile.data.entries()) {
      const sample = `${path}.data[${j}]`;
      fields(point, sample, ["x", "y"]);
      measurements(point, sample, ["x", "y"]);
    }
  }
}

function pair(value) {
  return Array.isArray(value) && value.length === 2 &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

const text = (value) => typeof value === "string";
const colour = (value) => text(value) && /^#[0-9a-f]{6}$/i.test(value);
const flag = (value) => typeof value === "boolean";
const ticks = (value) => Number.isInteger(value) && value > 0 && value <= 50;
const limits = (value) => pair(value) && value[0] !== value[1];

const bars = {
  title: text,
  colour,
  grid: flag,
  xLabel: text,
  xTickNumber: ticks,
};
const axes = { ...bars, yLabel: text, yTickNumber: ticks };
const curves = {
  ...axes,
  xRange: limits,
  yRange: limits,
  legend: flag,
  legendTitle: text,
  legendFormat: (value) => text(value) && /^\.[0-9]f$/.test(value),
  colourMap: (value) => Array.isArray(value) && value.length > 0 && [...value].every(colour),
};
const lines = { ...curves, lineWidth: (value) => Number.isFinite(value) && value > 0 };

function checkLayout(layout, allowed) {
  fields(layout, "layout", Object.keys(allowed));
  for (const [name, value] of Object.entries(layout)) {
    if (!allowed[name](value)) {
      throw new TypeError(`Invalid value at layout.${name}.`);
    }
  }
}
