// Restore each shared filter constraint once, before mounting the boards.
//
// SessionSelections collects initial values while plots are prepared. An
// existing selection, including an explicit clear, wins on a later mount.

const bindings = {
  range: {
    properties: "continuousProperties",
    selections: "continuousFilterSelectedRanges",
    request: "requestSetContinuousFilterRange",
  },
  selectedKeys: {
    properties: "categoricalProperties",
    selections: "categoricalFilterSelected",
    request: "requestSetCategoricalFilter",
  },
};

function selectionKey(type) {
  if (type === "MetaDataHistogram") {
    return "range";
  }
  if (type === "MetaDataBarChart") {
    return "selectedKeys";
  }
}

export function saveSelection(filter, plot) {
  const key = selectionKey(plot.type);
  if (!key) {
    return;
  }
  const binding = bindings[key];
  const dimId = filter[binding.properties].indexOf(plot.data.property);
  const current = filter[binding.selections][dimId];
  if (current !== undefined) {
    plot.state = { [key]: current.slice() };
  } else if (plot.state?.[key]) {
    // Rebinding to an untouched filter must discard the old opening state.
    delete plot.state;
  }
}

// Store a constraint on the filter only if no saved plot carries it.
export function filterSpecs(filters, boards) {
  const covered = new Map();
  function visit(plot) {
    const id = plot.data?.filterId;
    const key = selectionKey(plot.type);
    if (id && key) {
      if (!covered.has(id)) {
        covered.set(id, new Set());
      }
      covered.get(id).add(key + plot.data.property);
    }
    plot.plots?.forEach(visit);
  }
  for (const board of boards) {
    board.plots.forEach(visit);
  }
  return filters.map(filter => {
    const { id, datasetId } = filter;
    const state = [];
    for (const [key, binding] of Object.entries(bindings)) {
      filter[binding.selections].forEach((values, index) => {
        const property = filter[binding.properties][index];
        if (values.length && !covered.get(id)?.has(key + property)) {
          state.push({ property, [key]: values.slice() });
        }
      });
    }
    return state.length ? { id, datasetId, state } : { id, datasetId };
  });
}

export class SessionSelections {
  constructor() {
    this.pending = new Map();
  }

  collect(filter, property, state) {
    const key = state?.range ? "range" : "selectedKeys";
    const values = state?.[key];
    if (!values) {
      return;
    }
    const binding = bindings[key];
    const dimId = filter[binding.properties].indexOf(property);
    if (dimId < 0) {
      throw new TypeError(`Unknown ${key} property "${property}" on filter "${filter.id}".`);
    }
    if (key === "selectedKeys") {
      const categories = filter.categoricalUniqueValues[property];
      if (values.some(value => !categories.includes(value))) {
        throw new TypeError(`Unknown category for "${property}" on filter "${filter.id}".`);
      }
    }
    if (filter[binding.selections][dimId] !== undefined) {
      return;
    }
    if (!this.pending.has(filter)) {
      this.pending.set(filter, new Map());
    }
    const selections = this.pending.get(filter);
    const name = key + dimId;
    const previous = selections.get(name)?.values;
    if (previous && (previous.length !== values.length ||
      previous.some((value, i) => key === "range" ? value !== values[i] : !values.includes(value)))) {
      throw new TypeError(`Conflicting state for "${property}" on filter "${filter.id}".`);
    }
    selections.set(name, { binding, dimId, key, values });
  }

  apply() {
    for (const [filter, selections] of this.pending) {
      for (const { binding, dimId, key, values } of selections.values()) {
        // The user might have changed this filter during an asset read.
        if (filter[binding.selections][dimId] === undefined) {
          filter[binding.request].state = { dimId, [key]: values, brushing: false };
        }
      }
    }
  }
}
