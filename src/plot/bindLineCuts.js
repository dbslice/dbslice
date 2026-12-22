// Initialise dimension-driven cuts for SVG and WebGL line plots.
//
// bindLineCuts keeps cut positions in axis units. SVG supplies the data extents
// and WebGL supplies the initial camera ranges for the default midpoints.

import { mean } from "d3v7";

export function bindLineCuts(plot, xRange, yRange) {
  const cutsByDimension = new Map();
  const initialValues = new Map();
  for (const spec of plot.layout.cuts ?? []) {
    const name = spec.dimensionName;
    if (!name || cutsByDimension.has(name)) {
      continue;
    }
    const axisRange = spec.type === "x" ? xRange : yRange;
    initialValues.set(name, spec.value ?? mean(axisRange));
    cutsByDimension.set(name, { ...spec, line: null, brushing: false });
  }
  if (!cutsByDimension.size) {
    return;
  }

  // A value already set by another plot takes precedence over the cut's default.
  const dimensionValues = plot.bindDimensions({
    role: "cuts",
    names: cutsByDimension.keys(),
    initialValues,
    onChange(name, state) {
      cutsByDimension.get(name).value = state.value;
      plot.setCutLinePosition(name);
    },
  });

  for (const [name, cut] of cutsByDimension) {
    cut.value = dimensionValues.get(name);
  }
  plot.cuts = [...cutsByDimension.values()];
}
