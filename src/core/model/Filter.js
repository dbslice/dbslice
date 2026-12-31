// Select a population from a dataset without changing the dataset's bounds.
//
// Filter owns the current categorical choices, intervals and highlighted IDs.

import { Observable } from "board-box";
import crossfilter from "crossfilter2";

class Filter {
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

      // Assignment notifies subscribers synchronously, before labels are refreshed.
      filter.itemIdsInFilter.state = {
        itemIds: selectedRows.map((row) => row.itemId),
        brushing,
      };
      filter.labelsInFilter = selectedRows.map((row) => row.label);
    }
  }
}

export { Filter };
