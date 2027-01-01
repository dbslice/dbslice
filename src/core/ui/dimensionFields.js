// Choose a sample or bind a source axis to a named Context dimension.
//
// Editing fields never registers a control. The reader returns the bindings,
// initial values for new dimensions and an ordinary slider for each live name.

import { sourceDimensionRange } from "../model/Source.js";

function axisFields(parent, axis, range, existing) {
  const document = parent.ownerDocument;
  const group = document.createElement("fieldset");
  group.className = "dimension";
  const legend = document.createElement("legend");
  legend.textContent = axis;

  const mode = document.createElement("select");
  mode.setAttribute("aria-label", axis + " binding");
  const Option = document.defaultView.Option;
  mode.add(new Option("Fixed", "fixed"));
  if (range.min < range.max) {
    mode.add(new Option("New control", "new"));
    for (const [name, current] of existing) {
      if (Number.isFinite(current)) {
        mode.add(new Option("Use " + name, "shared:" + name));
      }
    }
  }

  const value = document.createElement("input");
  value.type = "number";
  value.setAttribute("aria-label", axis + " value");
  value.required = true;
  Object.assign(value, range);

  const control = document.createElement("input");
  control.type = "text";
  control.setAttribute("aria-label", axis + " control name");
  control.title = "Name this control to share it with other plots";
  control.placeholder = "Control name";
  control.required = true;
  control.value = axis;
  let suffix = 2;
  while (existing.has(control.value)) {
    control.value = axis + suffix++;
  }

  function showInputs() {
    value.hidden = mode.value.startsWith("shared:");
    value.disabled = value.hidden;
    control.hidden = mode.value !== "new";
    control.disabled = control.hidden;
  }
  mode.onchange = showInputs;
  showInputs();
  group.append(legend, mode, value, control);
  parent.append(group);
  return { axis, mode, value, control, range };
}

export function dimensionFields(parent, axes, dimensions) {
  const existing = new Map(dimensions.map(entry => [entry.name, entry.state.value]));
  const fields = Object.entries(axes).map(([axis, spec]) =>
    axisFields(parent, axis, sourceDimensionRange(spec), existing)
  );

  return function readDimensions() {
    const bindings = {};
    const additions = [];
    const sliders = new Map();
    for (const { axis, mode, value, control, range } of fields) {
      if (!value.disabled && !value.validity.valid) {
        const { min, max, step } = range;
        return { error: `Choose a sample for ${axis} from ${min} to ${max} in steps of ${step}.` };
      }
      if (mode.value === "fixed") {
        bindings[axis] = value.valueAsNumber;
        continue;
      }

      let name;
      if (mode.value === "new") {
        name = control.value.trim();
        if (!name) {
          return { error: `Name the new control for ${axis}.` };
        }
        if (existing.has(name) || sliders.has(name)) {
          return { error: `Control “${name}” already exists. Choose a different name.` };
        }
        additions.push({ name, value: value.valueAsNumber });
      } else {
        name = mode.value.slice("shared:".length);
      }
      bindings[axis] = name;
      if (!sliders.has(name)) {
        const { min, max, step } = range;
        sliders.set(name, { dimensionName: name, min, max, step });
      }
    }
    return { bindings, additions, sliders: [...sliders.values()] };
  };
}
