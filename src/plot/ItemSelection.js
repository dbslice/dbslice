// Keep the live membership of a line plot or viewer group separate from its specification.
//
// ItemSelection follows a filter or holds an explicit list. A request takes its
// IDs, labels and colour keys from the same ordered set of dataset rows.

class ItemSelection {
  constructor(plot, source, onChange) {
    this.plot = plot;
    this.source = source;
    this.onChange = onChange;
    this.listeners = [];

    const filters = plot.contextState?.filters ?? [];
    const filterId = source.filterId ?? plot.layout.filterId;
    const filter = filters.find((entry) => entry.id === filterId);
    this.datasetId = source.datasetId ?? filter?.datasetId;
    const highlightId = plot.layout.filterId ?? source.filterId;
    this.highlightFilter = filters.find((entry) => entry.id === highlightId);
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
    for (const { observable, id } of this.listeners) {
      this.plot.unsubscribe(observable, id);
    }
    this.listeners = [];

    if (filter) {
      this.datasetId = filter.datasetId ?? this.source.datasetId;
      if (!initial) {
        this.highlightFilter = filter;
      }
      const membership = filter.itemIdsInFilter;
      itemIds = membership.state.itemIds;
      // A controlled group can request a one-off initial list. Choosing a
      // filter in the selector switches back to following live membership.
      const follow = !initial || (this.source.autoFetchOnFilterChange ?? !this.plot.ctrl);
      if (follow) {
        this.listen(membership, (change) => {
          if (!change.brushing) {
            this.itemIds = change.itemIds.slice();
            this.onChange(this.itemIds);
          }
        });
      }
    }

    if (this.plot.highlightItems) {
      this.plot.filter = this.highlightFilter;
      const highlights = this.highlightFilter?.highlightItemIds;
      if (this.plot.layout.highlightItems && highlights) {
        this.listen(highlights, this.plot.highlightItems);
      }
    }
    this.itemIds = itemIds?.slice() ?? [];
    if (!initial) {
      this.onChange(this.itemIds);
    }
  }

  listen(observable, handler) {
    const id = this.plot.subscribe(observable, handler);
    this.listeners.push({ observable, id });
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
    plot.itemSelection = new ItemSelection(plot, plot.fetchData, () => {
      plot.fetchDataNow = true;
      plot.requestUpdate();
    });
    return;
  }
  const filterId = plot.layout.filterId ?? plot.fetchData?.filterId;
  plot.filter = plot.contextState?.filters?.find((entry) => entry.id === filterId);
  if (plot.layout.highlightItems && plot.filter?.highlightItemIds) {
    plot.subscribe(plot.filter.highlightItemIds, plot.highlightItems);
  }
}

export { ItemSelection, initLineSelection };
