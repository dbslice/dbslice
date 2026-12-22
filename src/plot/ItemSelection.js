// Keep the live membership of a line plot or viewer group separate from its specification.
//
// ItemSelection follows a filter or holds an explicit list. A request takes its
// IDs, labels and colour keys from the same ordered set of dataset rows.

class ItemSelection {
  constructor(plot, source, onChange) {
    this.plot = plot;
    this.source = source;
    this.onChange = onChange;

    const filterId = source.filterId ?? plot.layout.filterId;
    const filter = plot.getFilterById(filterId);
    this.datasetId = source.datasetId ?? filter?.datasetId;
    this.highlightFilterId = plot.ctrl?.layout?.filterId ?? plot.layout.filterId ?? source.filterId;
    if (source.getItemIdsFromFilter && filter) {
      this.select({ filter }, true);
    } else {
      this.select({ itemIds: source.itemIds }, true);
    }
  }

  select({ filter, itemIds }, initial = false) {
    if (this.plot.removed) {
      return;
    }
    if (filter) {
      this.datasetId = filter.datasetId ?? this.source.datasetId;
      if (!initial) {
        this.highlightFilterId = filter.id;
      }
      itemIds = filter.itemIdsInFilter.state.itemIds;
    }

    // A group can request a one-off initial list. Selecting a filter later
    // always follows live membership. Explicit IDs retain only the highlight.
    const follow = !initial || (this.source.autoFetchOnFilterChange ?? !this.plot.ctrl);
    this.plot.bindFilter({
      filterId: filter?.id,
      highlightFilterId: this.highlightFilterId,
      onChange: follow ? (change) => this.membershipChanged(change) : null,
    });
    this.itemIds = itemIds?.slice() ?? [];
    if (!initial) {
      this.onChange(this.itemIds);
    }
  }

  membershipChanged({ itemIds, brushing }) {
    if (!brushing) {
      this.itemIds = itemIds.slice();
      this.onChange(this.itemIds);
    }
  }

  snapshot() {
    const itemIds = this.itemIds.slice();
    const request = { ...this.source, itemIds };
    const dataset = this.plot.contextState?.datasets?.find((entry) => entry.id === this.datasetId);
    if (!dataset) {
      return request;
    }

    const byId = new Map(dataset.data.map((row) => [row.itemId, row]));
    const rows = itemIds.map((id) => byId.get(id));
    const config = { ...this.source.dataFilterConfig };
    config.itemLabels = rows.map((row) => row?.label);
    if (config.cProperty) {
      config.cPropertyValues = rows.map((row) => row?.[config.cProperty]);
    }
    request.dataFilterConfig = config;
    return request;
  }
}

function initLineSelection(plot) {
  if (plot.fetchData?.urlTemplate) {
    plot.itemSelection = new ItemSelection(plot, plot.fetchData, () => plot.requestDataUpdate());
    return;
  }
  plot.bindHighlight({ filterId: plot.layout.filterId ?? plot.fetchData?.filterId });
}

export { ItemSelection, initLineSelection };
