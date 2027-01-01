// Display note controls for actions supported by the mounted components.
//
// Keep the author's presets separate from the live filter. Restoring one
// control leaves any selections on other properties alone.

function append(parent, tag, text) {
  const node = parent.ownerDocument.createElement(tag);
  if (text) {
    node.textContent = text;
  }
  parent.append(node);
  return node;
}

function button(parent, label, action) {
  const node = append(parent, "button", label);
  node.type = "button";
  node.onclick = () => action();
  return node;
}

function selectionControls(controls, plot, state, signal) {
  const { filter, data } = plot;
  const key = plot.constructor.selectionKey;
  const property = data.property;
  const interval = key === "range";
  const saved = state?.[key] ?? [];
  const presets = new Map();
  function preset(label, values) {
    const change = filter.prepareState([{ property, [key]: values }], { replace: true });
    presets.set(button(controls, label, change), values);
    return change;
  }
  let reset = preset(interval ? "All cases" : "All categories", []);
  if (saved.length) {
    reset = preset(interval ? "Saved range" : "Saved categories", saved);
  }

  const details = append(controls, "details");
  const count = append(append(details, "summary"), "output");
  const ids = append(details, "div");
  ids.className = "figure-ids";
  const total = filter.allItemIds.length;
  function update({ itemIds }) {
    count.textContent = itemIds.length + " of " + total + " cases";
    const selected = new Set(itemIds);
    const ordered = filter.allItemIds.filter(id => selected.has(id));
    ids.textContent = ordered.length
      ? ordered.map(id => JSON.stringify(id)).join(", ")
      : "No matching cases";
    const active = filter.getSelection(property, key) ?? [];
    for (const [control, values] of presets) {
      const matches = values.length === active.length && values.every(value => active.includes(value));
      control.setAttribute("aria-pressed", matches);
    }
  }

  const selection = filter.itemIdsInFilter;
  update(selection.state);
  const token = selection.subscribe(update);
  signal.addEventListener("abort", () => selection.unsubscribeById(token), { once: true });
  return reset;
}

export function boardControls(controls, board, plots, signal) {
  const actions = [];
  for (const [index, box] of board.boxes.entries()) {
    const plot = box.component;
    if (plot.constructor.selectionKey && plot.filter) {
      actions.push(selectionControls(controls, plot, plots[index].state, signal));
    }
    if (plot.resetZoom && plot.layout.panZoom !== false) {
      const reset = () => plot.resetZoom();
      button(controls, "Reset zoom", reset);
      actions.push(reset);
    }
    if (plot.resetView) {
      const reset = () => plot.resetView();
      button(controls, "Reset view", reset);
      actions.push(reset);
    }
  }
  return () => {
    for (const action of actions) {
      action();
    }
  };
}
