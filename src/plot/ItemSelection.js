// Keep the live membership of a line plot or viewer group separate from its specification.
//
// ItemSelection tracks filtered or explicit IDs and looks up metadata in request order.
// In-memory profiles retain the complete series while membership changes.

class ItemSelection {
  constructor(plot, source, onChange) {
    this.plot = plot;
    this.source = source;
    this.onChange = onChange;
    this.selectionChanged = false;

    const sourceFilterId = source.filterId ?? plot.layout.filterId;
    const filter = plot.getFilterById(sourceFilterId);
    this.datasetId = source.datasetId ?? filter?.datasetId;
    this.highlightFilterId = plot.ctrl?.layout?.filterId ?? plot.layout.filterId ?? source.filterId;

    if (source.getItemIdsFromFilter && filter) {
      this.select({ filter }, true);
    } else {
      this.select({ itemIds: source.itemIds }, true);
    }
  }

  select({ filter, itemIds: explicitIds }, initial = false) {
    if (this.plot.removed) {
      return;
    }

    let selectedIds = explicitIds;
    if (filter) {
      this.datasetId = filter.datasetId ?? this.source.datasetId;
      if (!initial) {
        this.highlightFilterId = filter.id;
      }
      selectedIds = filter.itemIdsInFilter.state.itemIds;
    }

    // By default, line plots follow the initial filter and groups take its IDs once.
    // Selecting a filter later always follows it. Explicit IDs keep only the highlight.
    const followMembership = !initial || (this.source.autoFetchOnFilterChange ?? !this.plot.ctrl);
    this.plot.bindFilter({
      filterId: filter?.id,
      highlightFilterId: this.highlightFilterId,
      onChange: followMembership ? (change) => this.membershipChanged(change) : null,
    });

    this.itemIds = selectedIds?.slice() ?? [];
    if (!initial) {
      this.selectionChanged = true;
      this.onChange(this.itemIds);
    }
  }

  membershipChanged({ itemIds, brushing }) {
    if (!brushing) {
      this.itemIds = itemIds.slice();
      this.onChange(this.itemIds);
    }
  }

  /** Save a deliberate change of source. Ordinary filter updates only affect requests. */
  saveTo(description) {
    if (!this.selectionChanged) {
      return;
    }

    const source = { ...this.source, datasetId: this.datasetId };
    const filter = this.plot.filter;
    if (filter) {
      source.filterId = filter.id;
      source.getItemIdsFromFilter = true;
      source.autoFetchOnFilterChange = true;
      delete source.itemIds;
    } else {
      source.filterId = this.highlightFilterId;
      source.getItemIdsFromFilter = false;
      source.itemIds = this.itemIds.slice();
      delete source.autoFetchOnFilterChange;
    }

    description.layout = { ...description.layout, filterId: this.highlightFilterId };
    description.fetchData = source;
  }

  snapshot() {
    const itemIds = this.itemIds.slice();
    const request = { ...this.source, itemIds };
    const dataset = this.plot.contextState?.datasets?.find((entry) => entry.id === this.datasetId);
    if (!dataset) {
      return request;
    }

    // Keep a slot for a missing row so later labels and colours still match their URLs.
    const rowsById = new Map(dataset.data.map((row) => [row.itemId, row]));
    const selectedRows = itemIds.map((itemId) => rowsById.get(itemId));
    const config = { ...this.source.dataFilterConfig };
    config.itemLabels = selectedRows.map((row) => row?.label);
    if (config.cProperty) {
      config.cPropertyValues = selectedRows.map((row) => row?.[config.cProperty]);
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
  if (!plot.fetchData) {
    plot.bindFilterFromData();
    return;
  }
  plot.bindHighlight({ filterId: plot.layout.filterId ?? plot.fetchData?.filterId });
}

function selectedLineSeries(plot) {
  const series = plot.data?.series ?? [];
  if (plot.fetchData || !plot.filter) {
    return series;
  }
  // Preserve sample coordinates, typed IDs and the original series order.
  const selected = new Set(plot.filter.itemIdsInFilter.state.itemIds);
  return series.filter(profile => selected.has(profile.itemId));
}

function lineColourDomain(plot) {
  const property = plot.layout.cSet ?? plot.fetchData?.dataFilterConfig?.cProperty;
  if (Array.isArray(property)) {
    return property;
  }
  const filter = plot.filter ?? plot.highlightFilter;
  const domain = property ? filter?.categoricalUniqueValues?.[property] : undefined;
  if (domain || plot.fetchData || !plot.filter) {
    return domain;
  }
  // A plot can first mount while the filter excludes some colour keys.
  const keys = (plot.data?.series ?? []).map(row => row.cKey).filter(key => key !== undefined);
  return [...new Set(keys)];
}

export { ItemSelection, initLineSelection, selectedLineSeries, lineColourDomain };
