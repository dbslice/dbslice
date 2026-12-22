// Initialise dimension-driven cuts for SVG and WebGL line plots.
//
// bindLineCuts runs when the first usable ranges are available. Each renderer
// decides which range supplies its midpoint and how to draw the resulting cut.

import { mean } from "d3v7";

export function bindLineCuts(plot, xRange, yRange) {
  const cuts = new Map();
  const initialValues = new Map();
  for (const spec of plot.layout.cuts ?? []) {
    const name = spec.dimensionName;
    if (!name || cuts.has(name)) {
      continue;
    }
    const range = spec.type === "x" ? xRange : yRange;
    initialValues.set(name, spec.value ?? mean(range));
    cuts.set(name, { ...spec, line: null, brushing: false });
  }
  if (!cuts.size) {
    return;
  }

  const values = plot.bindDimensions({
    role: "cuts",
    names: cuts.keys(),
    initialValues,
    onChange(name, state) {
      cuts.get(name).value = state.value;
      plot.setCutLinePosition(name);
    },
  });
  for (const [name, cut] of cuts) {
    cut.value = values.get(name);
  }
  plot.cuts = [...cuts.values()];
}
