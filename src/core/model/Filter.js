// Select a population from a dataset without changing the dataset's bounds.
//
// Filter owns the current categorical choices, intervals and highlighted IDs.

import { Observable } from "board-box";
import crossfilter from "crossfilter2";
import { notifyObservers } from "../services/notifyObservers.js";
import { checkRange, nonblank, property, range, selectedKeys } from "./dataSchema.js";

const criteria = {
  range: {
    schema: range,
    properties: "continuousProperties",
    selections: "continuousFilterSelectedRanges",
    request: "requestSetContinuousFilterRange",
  },
  selectedKeys: {
    schema: selectedKeys,
    properties: "categoricalProperties",
    selections: "categoricalFilterSelected",
    request: "requestSetCategoricalFilter",
  },
};

class Filter {
  static schema = {
    type: "object",
    required: ["id", "datasetId"],
    additionalProperties: false,
    properties: {
      id: nonblank,
      datasetId: nonblank,
      state: {
        type: "array",
        items: {
          description: "Supply a property and either range or selectedKeys.",
          oneOf: Object.entries(criteria).map(([key, { schema }]) => ({
            type: "object",
            required: ["property", key],
            additionalProperties: false,
            properties: { property, [key]: schema },
          })),
        },
      },
    },
  };

  static checkState(state = []) {
    for (const entry of state) {
      checkRange(entry.range);
    }
  }

  constructor(options) {
    if (!options) {
      options = {};
    }

    this.type = options.type || "crossfilter";
    this.name = options.name || "filter";
    this.categoricalProperties = options.categoricalProperties || [];
    this.continuousProperties = options.continuousProperties || [];
    this.categoricalUniqueValues = options.categoricalUniqueValues || {};

    // Each filter owns a copy of the bounds for every continuous property.
    const extents = Object.entries(options.continuousExtents || {});
    this.continuousExtents = Object.fromEntries(
      extents.map(([name, extent]) => [name, extent.slice()])
    );
    this.categoricalFilterSelected = [];
    this.continuousFilterSelectedRanges = [];

    this.allItemIds = options.allItemIds ?? [];
    this.itemIdsInFilter = new Observable({
      flag: false,
      state: { itemIds: options.allItemIds, brushing: false },
    });
    this.requestSetContinuousFilterRange = new Observable({ flag: false, state: {} });
    this.requestSetCategoricalFilter = new Observable({ flag: false, state: {} });
    this.highlightItemIds = new Observable({ flag: false, state: { itemIds: [] } });

    if (this.type == "crossfilter") {
      this.cf = crossfilter(options.data);
      const cf = this.cf;
      this.allDim = cf.dimension((row) => row.itemId);
      this.categoricalDims = this.categoricalProperties.map((property) =>
        cf.dimension((row) => row[property])
      );
      this.continuousDims = this.continuousProperties.map((property) =>
        cf.dimension((row) => row[property])
      );
      this.categoricalDims.forEach((dimension) => dimension.filterAll());
      this.continuousDims.forEach((dimension) => dimension.filterAll());

      this.requestSetContinuousFilterRange.subscribe(
        crossfilterSetContinuousFilterRange.bind(this)
      );
      this.requestSetCategoricalFilter.subscribe(crossfilterSetCategoricalFilter.bind(this));
    }

    function crossfilterSetContinuousFilterRange(request) {
      const dimId = request.dimId;
      const range = Array.isArray(request.range) ? request.range.slice() : [];
      const brushing = request.brushing;
      const selectedRanges = this.continuousFilterSelectedRanges;
      const dimensions = this.continuousDims;

      // An empty range clears one constraint. Both endpoints of a selected range count.
      selectedRanges[dimId] = range;
      selectedRanges.forEach((selectedRange, i) => {
        const dimension = dimensions?.[i];
        if (!dimension) {
          return;
        }

        dimension.filterAll();
        if (selectedRange.length !== 0) {
          const [lower, upper] = selectedRange;
          // Missing measurements are not zero, even when the interval includes zero.
          dimension.filter((value) => value != null && value >= lower && value <= upper);
        }
      });

      publishSelection(this, brushing);
    }

    function crossfilterSetCategoricalFilter(request) {
      const dimId = request.dimId;
      const value = request.value;
      const brushing = request.brushing;
      const selections = this.categoricalFilterSelected;
      const dimensions = this.categoricalDims;

      // Restoring a session replaces the whole selection in one notification.
      // A click on a single category still toggles it.
      if (Array.isArray(request.selectedKeys)) {
        selections[dimId] = request.selectedKeys.slice();
      } else {
        const selected = selections[dimId] ??= [];
        const index = selected.indexOf(value);
        if (index !== -1) {
          selected.splice(index, 1);
        } else {
          selected.push(value);
        }
      }

      // Each dimension accepts any of its selected categories. With no choices it accepts all.
      selections.forEach((categories, i) => {
        const dimension = dimensions?.[i];
        if (!dimension) {
          return;
        }

        if (categories.length === 0) {
          dimension.filterAll();
        } else {
          dimension.filter((category) => categories.indexOf(category) > -1);
        }
      });

      publishSelection(this, brushing);
    }

    function publishSelection(filter, brushing) {
      // Crossfilter returns the rows matching all dimensions in descending item ID order.
      const selectedRows = filter.allDim?.top ? filter.allDim.top(Infinity) : options.data || [];

      // Listeners can synchronously read the labels or change the selection again.
      const itemIds = selectedRows.map((row) => row.itemId);
      filter.labelsInFilter = selectedRows.map((row) => row.label);
      notifyObservers(filter.itemIdsInFilter, { itemIds, brushing }, "Filter selection");
    }
  }

  getSelection(property, key) {
    const { properties, selections } = criteria[key];
    const index = this[properties].indexOf(property);
    return this[selections][index]?.slice();
  }

  /** Opening constraints respect a live selection. An explicit preset can replace it. */
  prepareState(state, { replace = false } = {}) {
    const pending = new Map();
    for (const { property, ...entry } of state) {
      const key = entry.range ? "range" : "selectedKeys";
      const values = entry[key];
      const binding = criteria[key];
      const dimId = this[binding.properties].indexOf(property);
      if (dimId < 0) {
        throw new TypeError(`Unknown ${key} property "${property}" on filter "${this.id}".`);
      }
      if (key === "selectedKeys") {
        const categories = this.categoricalUniqueValues[property];
        if (values.some(value => !categories.includes(value))) {
          throw new TypeError(`Unknown category for "${property}" on filter "${this.id}".`);
        }
      }

      // A live selection, including an explicit clear, wins on a later mount.
      if (!replace && this[binding.selections][dimId] !== undefined) {
        continue;
      }

      const name = key + dimId;
      const previous = pending.get(name)?.values;
      if (previous) {
        const sameLength = previous.length === values.length;
        const sameRange = key === "range" && sameLength &&
          previous.every((value, i) => value === values[i]);
        const sameCategories = key === "selectedKeys" && sameLength &&
          previous.every(value => values.includes(value));
        if (!sameRange && !sameCategories) {
          throw new TypeError(`Conflicting state for "${property}" on filter "${this.id}".`);
        }
      }
      pending.set(name, { binding, dimId, key, values: values.slice() });
    }

    return signal => {
      for (const { binding, dimId, key, values } of pending.values()) {
        signal?.throwIfAborted();
        if (replace || this[binding.selections][dimId] === undefined) {
          this[binding.request].state = { dimId, [key]: values, brushing: false };
        }
      }
    };
  }

  /** Preserve set and cleared criteria even when the last control has been removed. */
  toSpec(covered = []) {
    const { id, datasetId } = this;
    const state = [];
    for (const [key, binding] of Object.entries(criteria)) {
      this[binding.selections].forEach((values, index) => {
        const property = this[binding.properties][index];
        if (!covered.some(entry => entry.property === property && entry[key] !== undefined)) {
          state.push({ property, [key]: values.slice() });
        }
      });
    }
    return state.length ? { id, datasetId, state } : { id, datasetId };
  }
}

export { Filter };
