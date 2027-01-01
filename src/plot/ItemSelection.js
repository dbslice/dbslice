// Keep the live membership of a line plot or viewer group separate from its specification.
//
// ItemSelection tracks filtered or explicit IDs and saves deliberate edits.
// Plot.bindFilter supplies the most recent selection the plot accepted.

import { checkSourceItems } from "../core/model/Source.js";

class ItemSelection {
  constructor(plot, binding, onChange) {
    this.plot = plot;
    this.binding = binding;
    this.onChange = onChange;
    this.selectionChanged = false;

    this.highlightFilterId = plot.ctrl?.layout?.filterId
      ?? plot.layout.filterId ?? binding.filterId;
    this.lastFilterId = binding.filterId ?? binding.followFilterId ?? this.highlightFilterId;
    const filter = plot.getFilterById(this.lastFilterId);
    this.datasetId = binding.datasetId ?? filter?.datasetId;
    this.resident = binding.series != null;

    // Resident profiles already subscribe through bindFilterFromData. Keep the
    // full series on the plot, even when its opening selection is empty.
    if (this.resident) {
      this.pinnedIds = binding.itemIds?.slice();
      return;
    }

    // On a named source, a filterId in the data binding selects cases.
    // Direct fetchData settings can also use that field for hover alone.
    const selectFromFilter = plot.source?.id
      ? binding.filterId != null
      : binding.getItemIdsFromFilter;
    if (selectFromFilter && filter) {
      this.select({ filter }, true);
    } else {
      this.select({ itemIds: binding.itemIds }, true);
    }
  }

  get followFilterId() {
    return this.plot.filter?.id ?? this.lastFilterId;
  }

  get itemIds() {
    return this.plot.filteredItemIds ?? this.pinnedIds;
  }

  select({ filter, itemIds: explicitIds }, initial = false) {
    if (this.plot.removed) {
      return;
    }

    if (!initial && !filter && (this.binding.sourceId || this.resident)) {
      checkSourceItems(this.dataset, explicitIds);
    }

    // Line plots follow the initial filter by default. Session groups opt in explicitly.
    // A direct group without that option takes a snapshot of the initial IDs.
    const followMembership = !initial || (this.binding.autoFetchOnFilterChange ?? !this.plot.ctrl);

    // Resuming the same selection preserves an independent hover binding.
    const followFilterId = filter?.id ?? this.followFilterId;
    const switching = filter && !initial && filter.id !== this.followFilterId;
    const previous = this.plot.highlightFilter?.id ?? this.highlightFilterId;
    const highlightFilterId = switching ? filter.id : previous;
    this.plot.bindFilter({
      filterId: filter?.id,
      highlightFilterId,
      onChange: followMembership ? this.onChange : null,
    });

    this.lastFilterId = followFilterId;
    this.highlightFilterId = highlightFilterId;
    this.datasetId = filter?.datasetId ?? this.datasetId;
    this.pinnedIds = explicitIds?.slice() ?? [];
    if (!initial) {
      this.selectionChanged = true;
      this.onChange();
    }
  }

  /** Keep the source declaration when a user changes or pins the selection. */
  updateSpec(spec) {
    const { filter } = this.plot;
    const rebound = this.resident && filter && filter.id !== spec.data.filterId;
    if (!this.selectionChanged && !rebound) {
      return spec;
    }
    const data = spec.data;
    const highlightFilterId = this.plot.highlightFilter?.id ?? this.highlightFilterId;
    delete data.followFilterId;
    if (filter) {
      data.filterId = filter.id;
      delete data.itemIds;
      delete data.datasetId;
    } else {
      delete data.filterId;
      data.itemIds = this.itemIds.slice();
      if (this.binding.sourceId || this.resident) {
        data.datasetId = this.datasetId;
      }
      // The hover binding usually identifies the filter to resume, but it can be independent.
      if (this.followFilterId != null && this.followFilterId !== highlightFilterId) {
        data.followFilterId = this.followFilterId;
      }
    }

    if (highlightFilterId != null &&
      (spec.layout?.filterId !== undefined || highlightFilterId !== data.filterId)) {
      spec.layout = { ...spec.layout, filterId: highlightFilterId };
    }
    return spec;
  }

  /** Save a deliberate change of source in the legacy board format. */
  saveTo(description) {
    if (this.resident) {
      description.data = { ...description.data };
      this.updateSpec(description);
      return;
    }
    if (!this.selectionChanged) {
      return;
    }

    const binding = { ...this.binding, datasetId: this.datasetId };
    const filter = this.plot.filter;
    if (filter) {
      binding.filterId = filter.id;
      binding.getItemIdsFromFilter = true;
      binding.autoFetchOnFilterChange = true;
      delete binding.itemIds;
    } else {
      binding.filterId = this.followFilterId;
      binding.getItemIdsFromFilter = false;
      binding.itemIds = this.itemIds.slice();
      delete binding.autoFetchOnFilterChange;
    }

    description.layout = { ...description.layout, filterId: this.highlightFilterId };
    description.fetchData = binding;
  }

  get dataset() {
    return this.plot.contextState?.datasets?.find(entry => entry.id === this.datasetId);
  }
}

export { ItemSelection };
