// Keep the live membership of a line plot or viewer group separate from its specification.
//
// ItemSelection tracks filtered or explicit IDs and saves deliberate edits.
// A named source stays on its dataset when the user changes membership.

import { checkSourceItems } from "../core/model/Source.js";

class ItemSelection {
  constructor(plot, binding, onChange) {
    this.plot = plot;
    this.binding = binding;
    this.onChange = onChange;
    this.selectionChanged = false;

    const sourceFilterId = binding.filterId ?? plot.layout.filterId ?? plot.ctrl?.layout?.filterId;
    const filter = plot.getFilterById(sourceFilterId);
    this.datasetId = binding.datasetId ?? filter?.datasetId;
    this.highlightFilterId = plot.ctrl?.layout?.filterId ?? plot.layout.filterId ?? binding.filterId;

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

  select({ filter, itemIds: explicitIds }, initial = false) {
    if (this.plot.removed) {
      return;
    }

    const selectedIds = filter ? filter.itemIdsInFilter.state.itemIds : explicitIds;
    if (!initial && !filter && this.binding.sourceId) {
      checkSourceItems(this.dataset, selectedIds);
    }

    // Line plots follow the initial filter by default. Session groups opt in explicitly.
    // A direct group without that option takes a snapshot of the initial IDs.
    const followMembership = !initial || (this.binding.autoFetchOnFilterChange ?? !this.plot.ctrl);

    // Switching filters also switches highlights. Pinning IDs keeps the previous link.
    const highlightFilterId = filter && !initial ? filter.id : this.highlightFilterId;
    this.plot.bindFilter({
      filterId: filter?.id,
      highlightFilterId,
      onChange: followMembership ? (change) => this.membershipChanged(change) : null,
    });

    this.highlightFilterId = highlightFilterId;
    this.datasetId = filter?.datasetId ?? this.datasetId;
    this.itemIds = selectedIds?.slice() ?? [];
    if (!initial) {
      this.selectionChanged = true;
      this.onChange(this.itemIds);
    }
  }

  membershipChanged({ itemIds, brushing }) {
    if (!brushing || this.plot.updateDuringBrushing) {
      this.itemIds = itemIds.slice();
      this.onChange(this.itemIds);
    }
  }

  /** Keep the source declaration when a user changes or pins the selection. */
  updateSpec(spec) {
    if (!this.selectionChanged) {
      return spec;
    }
    const { filter } = this.plot;
    const data = spec.data;
    if (filter) {
      data.filterId = filter.id;
      delete data.itemIds;
      delete data.datasetId;
    } else {
      delete data.filterId;
      data.itemIds = this.itemIds.slice();
      if (this.binding.sourceId) {
        data.datasetId = this.datasetId;
      }
    }
    // Pinned cases still share hover with their original filter.
    if (this.highlightFilterId != null &&
      (spec.layout?.filterId !== undefined || this.highlightFilterId !== data.filterId)) {
      spec.layout = { ...spec.layout, filterId: this.highlightFilterId };
    }
    return spec;
  }

  /** Save a deliberate change of source in the legacy board format. */
  saveTo(description) {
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
      binding.filterId = this.highlightFilterId;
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
