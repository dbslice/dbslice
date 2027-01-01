// Coordinate the plot lifecycle, data requests and subscriptions within a box.
//
// Plot mounts the drawing area and accepts data from the current request.
// Each concrete plot supplies its bindings and implements updateContent().

import { Component } from "board-box";
import * as d3 from "d3v7";
import { icon } from "@fortawesome/fontawesome-svg-core";
import { faTrashCan, faFilter, faPlus, faThumbtack } from "@fortawesome/free-solid-svg-icons";
import { sourceFromFetchData } from "../core/model/fetchPlotData.js";
import { savePlotInputs } from "../core/composition/plotInputs.js";

// A session keeps authored inputs separately from resolved samples and renderer defaults.
function plotSpec(plot, data) {
  if (plot.fetchData || (!plot.spec && plot.ctrl)) {
    throw new TypeError("Use the trusted board format to save custom requests and controllers.");
  }
  if (!plot.spec && plot.source) {
    throw new TypeError("Saving a source requires a session declaration.");
  }
  const { title, icons, filterId, updateDuringBrushing } = plot.layout;
  const spec = plot.spec ? { ...plot.spec } : {
    type: plot.componentType,
    data: plot.data,
    layout: { icons },
  };
  if (data !== undefined) {
    spec.data = data;
  }
  if (!plot.spec && filterId != null) {
    spec.layout.filterId = filterId;
  }
  if (updateDuringBrushing !== undefined) {
    spec.layout = { ...spec.layout, updateDuringBrushing };
  }
  if (title !== undefined && title !== spec.layout?.title) {
    spec.layout = { ...spec.layout, title };
  }
  return structuredClone(spec);
}

class Plot extends Component {
  constructor(options = {}) {
    super(options);

    this.spec = options.spec;
    this.itemId = options.itemId ?? this.spec?.data?.itemId ?? options.data?.itemId ?? null;
    this.layout = options.layout ?? {};
    this.layout.icons ??= [];
    this.layout.margin ??= { top: 0, right: 0, bottom: 0, left: 0 };

    this.marginAdd = { top: 0, right: 0, bottom: 0, left: 0 };
    this.headerOffset = 0;

    this.data = options.data ?? {};

    this.source = options.source ?? sourceFromFetchData(options.fetchData);
    this.checkData = options.checkData;
    this.updateDuringBrushing = options.updateDuringBrushing
      ?? this.layout.updateDuringBrushing
      ?? this.source?.updateDuringBrushing;

    // A fetch replaces this.data. Retain the original input for board export.
    this.declaredData = this.source ? options.data ?? null : null;

    this.newData = true;
    this.fetchDataNow = true;
    this.fetchingData = false;
    this.fetchError = null;
    this.requestState = {};
    this._request = null;
    this.lastData = null;

    this.componentType = options.componentType || this.constructor.componentType || options.type;
    this.icons = [];

    this.filter = options.filter ?? null;
    this.inlineFilter = options.inlineFilter;
    // Only plots that follow data.filterId replace undefined with an ID or null.
    this._dataFilterId = undefined;
    this.highlightFilter = null;
    this._onHighlight = null;
    this.derivedDataStore = null;
    this.subscriptions = [];

    this._pendingFrame = null;
    this._initialUpdate = null;
    this._mounted = false;
    this._updateId = 0;
    this.removed = false;

    this.setCommonIcons();
  }

  // Direct JavaScript callers can still inspect or replace their request settings.
  get fetchData() {
    return this.source?.fetchData ?? null;
  }

  set fetchData(settings) {
    this.source = sourceFromFetchData(settings);
  }

  // Lifecycle

  make() {
    if (this.removed) {
      return;
    }
    if (this._mounted) {
      return this._initialUpdate;
    }

    this._mounted = true;
    this.updateHeader();
    this.createPlotArea();
    this.setLasts();
    this.captureBoxSharedState();
    this.initBindings();
    this.updatePinButton();

    // Board-box calls update() after make() and may lay out a new child again.
    // Share one update until layout finishes. Standalone plots use the same path.
    this._initialUpdate = Promise.resolve().then(() => {
      this._initialUpdate = null;
      return this.update();
    });
    return this._initialUpdate;
  }

  async update() {
    if (this._initialUpdate) {
      return this._initialUpdate;
    }
    if (this.removed || (this.fetchingData && !this.fetchDataNow)) {
      return;
    }

    // A later update can supersede either a fetch or an asynchronous content update.
    const updateId = ++this._updateId;
    const isCurrentUpdate = () => !this.removed && updateId === this._updateId;

    if (this.source && this.fetchDataNow) {
      const ready = await this.getData();
      if (!ready || !isCurrentUpdate()) {
        return;
      }
    }
    if (this.source && this.lastData === null) {
      return;
    }

    this.updateHeader();
    this.updatePlotAreaSize();

    try {
      if (this._dataFilterId !== undefined) {
        this.bindFilterFromData();
        // A resize or a pending frame can also reach the live crossfilter data.
        if (this.filter && !this.acceptsBrushState(this.filter.itemIdsInFilter.state)) {
          return;
        }
      }
      await this.updateContent();
    } catch (error) {
      if (isCurrentUpdate()) {
        // Even a successfully decoded URL or manifest can fail during loading.
        delete this.requestState.lastUrl;
        this.setFetchError(error);
      }
      return;
    }

    if (!isCurrentUpdate()) {
      return;
    }
    if (this.fetchError) {
      this.setFetchError(null);
    }

    // New marks may have appeared while the highlight was already active.
    if (this._onHighlight && this.highlightedItemIds.length) {
      this._onHighlight(this.highlightedItemIds);
    }
    this.setLasts();
    this.requestRender?.();
  }

  requestUpdate() {
    if (this.removed || this._initialUpdate || this._pendingFrame !== null) {
      return;
    }

    const win = this.ownerDocument?.defaultView ?? globalThis;
    this._pendingFrame = win.requestAnimationFrame(async () => {
      this._pendingFrame = null;
      await this.update();
    });
  }

  requestDataUpdate() {
    this.fetchDataNow = true;
    this.requestUpdate();
  }

  // Plot hooks

  createPlotArea() {}

  // In-memory plots follow the drag by default. Every plot accepts the final value.
  acceptsBrushState({ brushing }) {
    return !brushing || (this.updateDuringBrushing ?? !this.source);
  }

  initBindings() {
    const source = this.source;
    if (source?.dimensionNames) {
      this.bindDimensions({
        names: source.dimensionNames,
        onChange(name, state) {
          if (this.acceptsBrushState(state)) {
            this.requestDataUpdate();
          }
        },
      });
    }
    if (source?.derivedDataName) {
      this.bindDerivedData({ name: source.derivedDataName });
    }
  }

  async updateContent() {}

  // Data requests

  async getData() {
    if (this.removed || !this.source || !this.fetchDataNow) {
      return false;
    }

    this._request?.abort();
    const request = new AbortController();
    this._request = request;
    this.fetchDataNow = false;
    this.fetchingData = true;

    const trafficLight = this.boardEvents?.ui?.setTrafficLight;
    if (trafficLight) {
      trafficLight.state = "fetching";
    }

    // A selection can change before its scheduled update starts. Custom
    // transforms can also finish long after the original fetch was aborted.
    const isCurrentRequest = () => !request.signal.aborted && !this.fetchDataNow && !this.removed;

    try {
      const selection = this.itemSelection;
      // Keep the resolved URL local until the plot accepts the result.
      const requestState = { ...this.requestState };
      const result = await this.source.read({
        itemId: this.itemId,
        itemIds: selection?.itemIds,
        maxItems: this.declaredData?.maxItems,
        dataset: selection?.dataset,
        dimensions: this.contextState?.dimensions,
        derivedData: this.derivedDataStore?.data,
        signal: request.signal,
        requestState,
      });
      if (!isCurrentRequest()) {
        return false;
      }

      if (result == null || (result.__noUpdate && this.lastData === null)) {
        // A dimension or derived store may not be ready at mount time.
        this.fetchDataNow = true;
        return false;
      }

      if (!result.__noUpdate) {
        this.checkData?.(result);
        this.requestState = requestState;
        this.data = result;
        this.lastData = result;
        this.newData = true;
      }
      this.setFetchError(null);
      return true;
    } catch (error) {
      if (isCurrentRequest()) {
        this.setFetchError(error);
        request.abort();
      }
      return false;
    } finally {
      if (this._request === request) {
        this._request = null;
        this.fetchingData = false;
      }

      // The board counts every request, including those superseded by a later one.
      if (trafficLight) {
        trafficLight.state = "fetched";
      }
    }
  }

  setFetchError(error) {
    this.fetchError = error;
    if (error) {
      this.fetchDataNow = true;
    }

    const element = this.element;
    if (!element) {
      return;
    }

    d3.select(element)
      .selectAll(":scope > .plot-fetch-error")
      .data(error ? [error] : [])
      .join("div")
      .attr("class", "plot-fetch-error")
      .attr("role", "status")
      .style("position", "absolute")
      .style("z-index", 2)
      .style("background", "white")
      .text((failure) => failure.message ?? String(failure));
  }

  // Board export

  toSpec() {
    return plotSpec(this);
  }

  // Only components whose population follows a filter opt into saving this binding.
  filteredSpec(data) {
    const spec = plotSpec(this, data);
    if (this.filter?.id !== undefined) {
      delete spec.data.items;
      spec.data.filterId = this.filter.id;
    }
    return spec;
  }

  toJson() {
    if (this.source && !this.fetchData) {
      throw new TypeError("Use toSpec() to save a named source.");
    }
    if (typeof this.componentType !== "string" || !this.componentType.trim()) {
      throw new TypeError("Cannot save a plot without a componentType.");
    }

    const description = {
      type: this.componentType,
      layout: this.layout,
      data: this.fetchData ? this.declaredData : this.data,
      fetchData: this.fetchData,
      ctrl: this.ctrl ? { ...this.ctrl } : null,
    };
    if (this.itemId != null) {
      description.itemId = this.itemId;
    }

    // A group stores its selection on the controller that recreates the children.
    if (this.itemSelection) {
      const selectionOwner = description.ctrl ?? description;
      this.itemSelection.saveTo(selectionOwner);
    } else if (this.filter && description.data?.filterId != null) {
      description.data = { ...description.data, filterId: this.filter.id };
    }
    if (this.derivedDataStore && this.fetchData?.derivedDataName) {
      description.fetchData = {
        ...this.fetchData,
        derivedDataName: this.derivedDataStore.name,
      };
    }

    return savePlotInputs(description);
  }

  // Shared inputs

  getFilterById(filterId) {
    if (filterId == null) {
      return this.inlineFilter ?? null;
    }
    return this.contextState?.filters?.find((entry) => entry.id === filterId) ?? null;
  }

  /** Follow the input filter from mount. Manual selections last until the declared ID changes. */
  bindFilterFromData() {
    // An omitted ID keeps the inline default. An explicit null clears the filter.
    const defaultId = this.declaredData?.filterId ?? null;
    const { filterId = defaultId } = this.data ?? {};
    if (filterId !== this._dataFilterId) {
      const highlightFilterId = this.layout.filterId ?? filterId;
      this.bindFilter({ filterId, highlightFilterId, scheduleUpdate: false });
      this._dataFilterId = filterId;
    }
  }

  canBindFilter(filter) {
    return true;
  }

  bindFilter({
    filterId,
    onChange = this.requestUpdate,
    highlightFilterId = this.layout.filterId ?? filterId,
    scheduleUpdate = true,
  }) {
    if (this.removed) {
      return null;
    }

    const filter = this.getFilterById(filterId);
    if (filter && !this.canBindFilter(filter)) {
      throw new TypeError(`Cannot bind ${this.componentType} to filter "${filterId}".`);
    }
    const previousFilter = this.filter;
    this.releaseBindings("filter");
    this.filter = filter;
    // Each publication supplies a fresh array. Keep the last one this plot
    // accepted so a pin during a drag captures the cases visible here.
    this.filteredItemIds = filter?.itemIdsInFilter.state.itemIds;
    this.updatePinButton();
    if (onChange) {
      this.subscribe(filter?.itemIdsInFilter, state => {
        if (this.acceptsBrushState(state)) {
          this.filteredItemIds = state.itemIds;
          return onChange.call(this, state);
        }
      }, "filter");
    }
    this.bindHighlight({ filterId: highlightFilterId });

    if (scheduleUpdate && previousFilter !== this.filter && this._updateId > 0) {
      this.requestUpdate();
    }
    return this.filter;
  }

  get highlightedItemIds() {
    return this.highlightFilter?.highlightItemIds?.state?.itemIds ?? [];
  }

  publishHighlight(itemIds) {
    if (this._onHighlight) {
      this.highlightFilter.highlightItemIds.state = { itemIds };
    }
  }

  bindHighlight({
    filterId = this.filter?.id,
    enabled = this.layout.highlightItems ?? true,
    onChange = this.highlightItems,
  } = {}) {
    if (this.removed) {
      return [];
    }

    // Clear marks from the previous filter before listening to its replacement.
    if (this._onHighlight && this.highlightedItemIds.length) {
      this._onHighlight([]);
    }
    this.releaseBindings("highlight");

    this.highlightFilter = this.getFilterById(filterId);
    const highlights = this.highlightFilter?.highlightItemIds;
    this._onHighlight = enabled && highlights ? onChange : null;
    if (this._onHighlight) {
      const showItems = ({ itemIds }) => onChange.call(this, itemIds);
      this.subscribe(highlights, showItems, "highlight");
      if (this._updateId > 0 && this.highlightedItemIds.length) {
        this._onHighlight(this.highlightedItemIds);
      }
    }
    return this.highlightedItemIds;
  }

  /**
   * A dimension can drive a URL, a cut and a camera independently.
   * Replace listeners for this role and keep any value already set by another plot.
   */
  bindDimensions({
    names = [],
    initialValues = new Map(),
    role = "data",
    onChange = this.requestDataUpdate,
  }) {
    const values = new Map();
    if (this.removed) {
      return values;
    }

    const bindingKey = `dimensions:${role}`;
    this.releaseBindings(bindingKey);
    const dimensions = this.contextState?.dimensions ?? [];
    const createDimension = this.contextEvents.dimensions?.create;

    for (const name of new Set(names)) {
      if (!name) {
        continue;
      }

      let dimension = dimensions.find((entry) => entry.name === name);
      const initialValue = initialValues.get(name) ?? null;
      const initialise = createDimension &&
        (!dimension || (dimension.state.value == null && initialValue != null));
      if (initialise) {
        createDimension.state = { name, value: initialValue };
        dimension = dimensions.find((entry) => entry.name === name);
      }

      values.set(name, dimension?.state.value ?? initialValue);
      this.subscribe(dimension, (state) => onChange.call(this, name, state), bindingKey);
    }
    return values;
  }

  bindDerivedData({ name, onChange = this.requestDataUpdate }) {
    if (this.removed) {
      return;
    }
    if (this.source?.id && this.source.derivedDataName && this.source.derivedDataName !== name) {
      throw new TypeError("Choose a different named source to change the derived store.");
    }

    const previousStore = this.derivedDataStore;
    this.releaseBindings("derived");

    const stores = this.contextState?.derivedData ?? [];
    let store = stores.find((entry) => entry.name === name);
    const createStore = this.contextEvents.derivedData?.createStore;
    if (name && !store && createStore) {
      createStore.state = { name };
      store = stores.find((entry) => entry.name === name);
    }

    this.derivedDataStore = store ?? null;
    if (store) {
      this.subscribe(store.newData, () => onChange.call(this, store.data), "derived");
    }
    if (previousStore !== this.derivedDataStore && this._updateId > 0) {
      this.requestDataUpdate();
    }
    return store?.data;
  }

  // Shared state

  captureBoxSharedState() {
    this._boxRaw = this.sharedState;
  }

  get boxRaw() {
    return this._boxRaw ?? this.sharedState;
  }

  get boxState() {
    return this.boxRaw?.state ?? this.boxRaw;
  }

  get boxEvents() {
    return this.boxRaw?.events ?? {};
  }

  get boxServices() {
    return this.boxRaw?.services ?? this.boxRaw ?? {};
  }

  get contextRaw() {
    return this.sharedStateByAncestorId?.context;
  }

  get contextState() {
    return this.contextRaw?.state ?? this.contextRaw;
  }

  get contextEvents() {
    return this.contextRaw?.events ?? {};
  }

  get contextServices() {
    return this.contextRaw?.services ?? this.contextRaw ?? {};
  }

  get boardStateRaw() {
    return this.sharedStateByAncestorId?.[this.boardId];
  }

  get boardState() {
    return this.boardStateRaw?.state ?? this.boardStateRaw;
  }

  get boardEvents() {
    return this.boardStateRaw?.events ?? {};
  }

  get boardServices() {
    return this.boardStateRaw?.services ?? this.boardStateRaw ?? {};
  }

  get plotGroupStateRaw() {
    // The immediate owner can also be a plain box or the board itself.
    const parents = (this.ancestorIds ?? []).filter((id) => id !== "context");
    const parentId = parents[parents.length - 1];
    return parentId ? this.sharedStateByAncestorId?.[parentId] : null;
  }

  get plotGroupState() {
    return this.plotGroupStateRaw?.state ?? this.plotGroupStateRaw;
  }

  get plotGroupEvents() {
    return this.plotGroupStateRaw?.events ?? {};
  }

  get plotGroupServices() {
    return this.plotGroupStateRaw?.services ?? this.plotGroupStateRaw ?? {};
  }

  get plotInteractionController() {
    return this.boardServices?.plotInteractions ?? null;
  }

  // Plot geometry in CSS pixels

  get plotAreaWidth() {
    return (
      this.width -
      this.layout.margin.left -
      this.layout.margin.right -
      this.marginAdd.left -
      this.marginAdd.right
    );
  }

  get plotAreaHeight() {
    return (
      this.height -
      this.layout.margin.top -
      this.layout.margin.bottom -
      this.headerOffset -
      this.marginAdd.top -
      this.marginAdd.bottom
    );
  }

  get plotAreaLeft() {
    return this.layout.margin.left + this.marginAdd.left;
  }

  get plotAreaTop() {
    return this.layout.margin.top + this.headerOffset + this.marginAdd.top;
  }

  get marginTotal() {
    return {
      top: this.layout.margin.top + this.marginAdd.top,
      right: this.layout.margin.right + this.marginAdd.right,
      bottom: this.layout.margin.bottom + this.marginAdd.bottom,
      left: this.layout.margin.left + this.marginAdd.left,
    };
  }

  get plotAreaId() {
    return `${this.id}-plot-area`;
  }

  setLasts() {
    this.lastWidth = this.width;
    this.lastHeight = this.height;
    this.lastLeft = this.left;
    this.lastTop = this.top;
  }

  // Plot area

  addPlotAreaDiv() {
    const container = d3.select(this.element);
    container.style("pointer-events", "all");
    container
      .append("div")
      .attr("id", `${this.plotAreaId}`)
      .attr("class", "plot-area")
      .style("position", "absolute")
      .call(setPlotAreaBounds, this)
      .style("pointer-events", "auto");
  }

  addPlotAreaSvg() {
    const container = d3.select(this.element);
    container.style("pointer-events", "all");
    container
      .append("svg")
      .attr("id", `${this.plotAreaId}`)
      .attr("class", "plot-area")
      .style("position", "absolute")
      .call(setPlotAreaBounds, this)
      .style("overflow", "visible")
      .style("pointer-events", "auto");
  }

  updatePlotAreaSize() {
    const container = d3.select(this.element);
    const plotArea = container.select(".plot-area");
    if (plotArea.empty()) {
      return;
    }
    plotArea.call(setPlotAreaBounds, this);
  }

  get plotAreaSel() {
    return d3.select(this.ownerDocument.getElementById(this.plotAreaId));
  }

  // Header and plot actions

  updateHeader() {
    const container = d3.select(this.element);
    // A group may contain several headers. Only update this component's own
    // title and actions, including the case of icons without a title.
    let header = container.selectChild(".plot-title");
    if (!this.layout.title && !this.icons.length) {
      header.remove();
      this.headerOffset = 0;
      return;
    }

    if (header.empty()) {
      header = container.append("div")
        .attr("class", "plot-title")
        .attr("id", `${this.id}-plot-title`)
        .style("position", "absolute")
        .style("top", "0")
        .style("left", "0")
        .style("width", "100%")
        .style("display", "flex")
        .style("align-items", "center");
      header.append("span");
      if (this.icons.length) {
        const buttons = header.append("div")
          .attr("class", "plot-icons")
          .attr("id", `${this.id}-plot-icons`)
          .style("display", "flex")
          .style("margin-left", "auto")
          .selectAll("button")
          .data(this.icons)
          .join("button")
          .attr("class", "plot-icon")
          .attr("type", "button")
          .attr("aria-label", entry => entry.label)
          .attr("title", entry => entry.label)
          .html(entry => icon(entry.icon).html)
          .on("click", (event, entry) => entry.action());
        this.pinButton = buttons.filter(entry => entry.icon === faThumbtack).node();
      }
    }
    header.selectChild("span").text(this.layout.title ?? "");
    this.headerOffset = header.node().clientHeight + 3;
  }

  setCommonIcons() {
    const icons = this.icons;
    this.layout.icons.forEach((name) => {
      if (name === "remove") {
        icons.push({
          label: "Remove plot",
          icon: faTrashCan,
          action: () => {
            this.removePlot();
          },
        });
      } else if (name === "pin") {
        icons.push({
          label: "Pin cases",
          icon: faThumbtack,
          action: () => this.togglePin(),
        });
      } else if (name === "filter") {
        icons.push({
          label: "Select items",
          icon: faFilter,
          action: () => {
            this.selectItemIds();
          },
        });
      } else if (name === "add") {
        icons.push({
          label: "Add plot",
          icon: faPlus,
          action: () => {
            this.addPlot();
          },
        });
      }
    });
  }

  updatePinButton() {
    if (!this.pinButton) {
      return;
    }
    const id = this.itemSelection?.followFilterId;
    const target = id && this.getFilterById(id);
    this.pinButton.hidden = !target || !this.canBindFilter(target);
    if (this.pinButton.hidden) {
      return;
    }
    this.pinButton.setAttribute("aria-pressed", String(!this.filter));
    this.pinButton.title = this.filter ? "Pin current cases" : `Follow filter “${id}”`;
  }

  togglePin() {
    if (this.pinButton.hidden) {
      return;
    }
    const { fetchByItemIds, fetchByFilter } = this.boxEvents.data;
    if (this.filter) {
      fetchByItemIds.state = { itemIds: this.itemSelection.itemIds.slice() };
    } else {
      fetchByFilter.state = { filterId: this.itemSelection.followFilterId };
    }
  }

  selectItemIds() {
    this.plotInteractionController?.openItemSelector(this);
  }

  addPlot() {
    this.plotInteractionController?.openFilterPlotSelector(this);
  }

  removePlot() {
    const updateBoxes = this.plotGroupEvents?.boxes?.update || this.boardEvents?.boxes?.update;
    if (updateBoxes) {
      updateBoxes.state = { boxesToAdd: [], boxesToRemove: [this.boxId] };
    }
  }

  // Subscriptions and removal

  subscribe(observable, handler, key) {
    if (this.removed || !observable || !handler) {
      return null;
    }
    const bound = handler.bind(this);
    const id = observable.subscribe(bound);
    this.subscriptions.push({ observable, id, key });
    return id;
  }

  releaseBindings(key) {
    this.subscriptions = this.subscriptions.filter((subscription) => {
      if (subscription.key !== key) {
        return true;
      }
      subscription.observable.unsubscribeById(subscription.id);
      return false;
    });
  }

  unsubscribe(observable, id) {
    observable.unsubscribeById(id);
    this.subscriptions = this.subscriptions.filter(
      (subscription) => subscription.observable !== observable || subscription.id !== id
    );
  }

  removeSubscriptions() {
    this.subscriptions.forEach(({ observable, id }) => {
      observable.unsubscribeById(id);
    });
    this.subscriptions = [];
  }

  remove() {
    this.removed = true;
    this._request?.abort();
    if (this._pendingFrame !== null) {
      const win = this.ownerDocument?.defaultView ?? globalThis;
      win.cancelAnimationFrame(this._pendingFrame);
      this._pendingFrame = null;
    }

    this.removeSubscriptions();
    this._onHighlight = null;
    this.highlightFilter = null;
    this.filter = null;
    this.filteredItemIds = undefined;
    this.derivedDataStore = null;
  }
}

// Both surfaces use CSS pixels. Keep the element attributes in step with the styles.
function setPlotAreaBounds(area, plot) {
  area
    .style("top", `${plot.plotAreaTop}px`)
    .style("left", `${plot.plotAreaLeft}px`)
    .style("width", `${plot.plotAreaWidth}px`)
    .style("height", `${plot.plotAreaHeight}px`)
    .attr("width", plot.plotAreaWidth)
    .attr("height", plot.plotAreaHeight);
}

export { Plot };
