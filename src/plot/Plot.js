// Coordinate the plot lifecycle, data requests and subscriptions within a box.
//
// Plot owns the current request. Concrete plots supply their area, bindings and content.

import { Component } from "board-box";
import * as d3 from "d3v7";
import { icon } from "@fortawesome/fontawesome-svg-core";
import { faXmark, faFilter, faPlus } from "@fortawesome/free-solid-svg-icons";
import { fetchPlotData } from "../core/model/fetchPlotData.js";
import { savePlotInputs } from "../core/composition/plotInputs.js";

class Plot extends Component {
  constructor(options = {}) {
    super(options);
    this.itemId = options.itemId ?? null;
    this.layout = options.layout ?? {};
    this.layout.icons ??= [];
    this.layout.margin ??= { top: 0, right: 0, bottom: 0, left: 0 };

    this.marginAdd = { top: 0, right: 0, bottom: 0, left: 0 };

    this.data = options.data ?? {};
    // Some board descriptions use an empty object for a plot with no source.
    const source = options.fetchData;
    this.fetchData = source && Object.keys(source).length ? source : null;
    // A successful fetch replaces this.data. Only the supplied input belongs in a board.
    this.declaredData = this.fetchData ? options.data ?? null : null;

    this.headerOffset = 0;
    this.newData = true;
    this.fetchDataNow = true;
    this.fetchingData = false;
    this.fetchError = null;
    this.requestState = {};
    this._request = null;
    this.lastData = null;

    this.componentType = options.componentType || this.constructor.componentType || options.type;
    this.icons = [];
    this.filter = null;
    // Only plots that call bindFilterFromData() follow a declared filter ID.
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

  // ---- Structured shared state convenience ----
  get contextRaw() {
    return this.sharedStateByAncestorId?.context;
  }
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
    const ids = (this.ancestorIds ?? []).filter((id) => id !== "context");
    const nearest = ids.length ? ids[ids.length - 1] : null;
    return nearest ? this.sharedStateByAncestorId?.[nearest] : null;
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

  // ---- Geometry helpers ----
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

  toJson() {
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

    // Export bindings without writing transient request results back into their sources.
    if (this.itemSelection) {
      this.itemSelection.saveTo(description.ctrl ?? description);
    } else if (this.filter && description.data?.filterId != null) {
      description.data = { ...description.data, filterId: this.filter.id };
    }
    if (this.derivedDataStore && this.fetchData?.derivedDataName) {
      description.fetchData = { ...this.fetchData, derivedDataName: this.derivedDataStore.name };
    }
    return savePlotInputs(description);
  }

  setLasts() {
    this.lastWidth = this.width;
    this.lastHeight = this.height;
    this.lastLeft = this.left;
    this.lastTop = this.top;
  }

  // ---- Lifecycle ----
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

    // Board-box calls update() after make() and may lay out a new child again.
    // Use the final geometry from this turn, even when mounted without a box.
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
    const updateId = ++this._updateId;
    if (this.fetchData && this.fetchDataNow) {
      const ready = await this.getData();
      if (!ready || this.removed || updateId !== this._updateId) {
        return;
      }
    }
    if (this.fetchData && this.lastData === null) {
      return;
    }

    this.updateHeader();
    this.updatePlotAreaSize();
    try {
      if (this._dataFilterId !== undefined) {
        this.bindFilterFromData();
      }
      await this.updateContent();
    } catch (error) {
      if (!this.removed && updateId === this._updateId) {
        // Even a successfully decoded URL or manifest can fail during loading.
        delete this.requestState.lastUrl;
        this.setFetchError(error);
      }
      return;
    }

    // A newer update can finish while an older model is still loading.
    if (this.removed || updateId !== this._updateId) {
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
    this._pendingFrame = requestAnimationFrame(async () => {
      this._pendingFrame = null;
      await this.update();
    });
  }

  createPlotArea() {}
  async updateContent() {}

  initBindings() {
    const source = this.fetchData;
    if (source?.getUrlFromDimensions) {
      this.bindDimensions({ names: source.getUrlFromDimensions.dimensionNames });
    }
    if (source?.derivedDataName) {
      this.bindDerivedData({ name: source.derivedDataName });
    }
  }

  requestDataUpdate() {
    this.fetchDataNow = true;
    this.requestUpdate();
  }

  // ---- Shared inputs ----
  getFilterById(filterId) {
    if (filterId == null) {
      return null;
    }
    return this.contextState?.filters?.find((entry) => entry.id === filterId) ?? null;
  }

  /** Follow the input filter from mount. Manual selections last until the declared ID changes. */
  bindFilterFromData() {
    // An omitted ID keeps the inline default. An explicit null clears the filter.
    const defaultId = this.declaredData?.filterId ?? null;
    const { filterId = defaultId } = this.data ?? {};
    if (filterId !== this._dataFilterId) {
      this.bindFilter({ filterId, scheduleUpdate: false });
      this._dataFilterId = filterId;
    }
  }

  bindFilter({
    filterId,
    onChange = this.requestUpdate,
    highlightFilterId = filterId,
    scheduleUpdate = true,
  }) {
    if (this.removed) {
      return null;
    }
    const previous = this.filter;
    this.releaseBindings("filter");
    this.filter = this.getFilterById(filterId);
    this.subscribe(this.filter?.itemIdsInFilter, onChange, "filter");
    this.bindHighlight({ filterId: highlightFilterId });
    if (scheduleUpdate && previous !== this.filter && this._updateId > 0) {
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
    if (this._onHighlight && this.highlightedItemIds.length) {
      this._onHighlight([]);
    }
    this.releaseBindings("highlight");
    this.highlightFilter = this.getFilterById(filterId);
    const highlights = this.highlightFilter?.highlightItemIds;
    this._onHighlight = enabled && highlights ? onChange : null;
    if (this._onHighlight) {
      this.subscribe(highlights, ({ itemIds }) => onChange.call(this, itemIds), "highlight");
      if (this._updateId > 0 && this.highlightedItemIds.length) {
        this._onHighlight(this.highlightedItemIds);
      }
    }
    return this.highlightedItemIds;
  }

  /** A dimension can drive a URL, a cut and a camera independently. Rebind
   * only the named use and keep the live value when another plot set it first. */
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
    const key = `dimensions:${role}`;
    this.releaseBindings(key);
    const dimensions = this.contextState?.dimensions ?? [];
    const create = this.contextEvents.dimensions?.create;
    for (const name of new Set(names)) {
      if (!name) {
        continue;
      }
      let dimension = dimensions.find((entry) => entry.name === name);
      const value = initialValues.get(name) ?? null;
      if (create && (!dimension || (dimension.state.value == null && value != null))) {
        create.state = { name, value };
        dimension = dimensions.find((entry) => entry.name === name);
      }
      values.set(name, dimension?.state.value ?? value);
      this.subscribe(dimension, (state) => onChange.call(this, name, state), key);
    }
    return values;
  }

  bindDerivedData({ name, onChange = this.requestDataUpdate }) {
    if (this.removed) {
      return;
    }
    const previous = this.derivedDataStore;
    this.releaseBindings("derived");
    const stores = this.contextState?.derivedData ?? [];
    let store = stores.find((entry) => entry.name === name);
    const create = this.contextEvents.derivedData?.createStore;
    if (name && !store && create) {
      create.state = { name };
      store = stores.find((entry) => entry.name === name);
    }
    this.derivedDataStore = store ?? null;
    if (store) {
      this.subscribe(store.newData, () => onChange.call(this, store.data), "derived");
    }
    if (previous !== this.derivedDataStore && this._updateId > 0) {
      this.requestDataUpdate();
    }
    return store?.data;
  }

  // ---- Header + icons ----
  addTitle() {
    const container = d3.select(`#${this.id}`);
    if (!this.layout.title) {
      container.select(".plot-title").remove();
      this.headerOffset = 0;
      return;
    }
    const title = container.select(".plot-title");
    if (title.empty()) {
      const newTitle = container
        .append("div")
        .attr("class", "plot-title")
        .attr("id", `${this.id}-plot-title`)
        .style("position", "absolute")
        .style("top", "0")
        .style("left", "0")
        .style("width", "100%")
        .text(this.layout.title);
      this.headerOffset = (newTitle.node()?.clientHeight ?? 0) + 3;
    } else {
      title.text(this.layout.title);
      this.headerOffset = (title.node()?.clientHeight ?? 0) + 3;
    }
  }

  addIcons() {
    const container = d3.select(`#${this.id}`);
    const iconList = this.icons;
    if (!iconList || !iconList.length) {
      container.select(".plot-icons").remove();
      return;
    }
    const title = container.select(".plot-title");
    let iconContainer = container.select(".plot-title").select(".plot-icons");
    if (iconContainer.empty()) {
      iconContainer = title.empty() ? container.append("div") : title.append("div");
      iconContainer
        .attr("class", "plot-icons")
        .attr("id", `${this.id}-plot-icons`)
        .style("position", "absolute")
        .style("top", "0")
        .style("right", "0");
    }

    const icons = iconContainer.selectAll(".plot-icon").data(iconList);

    icons
      .enter()
      .append("div")
      .attr("class", "plot-icon")
      .html((d) => icon(d.icon).html)
      .on("click", (e, d) => d.action());
    icons.exit().remove();
  }

  setCommonIcons() {
    const icons = this.icons;
    this.layout.icons.forEach((iconAlias) => {
      if (iconAlias === "remove") {
        icons.push({ icon: faXmark, action: () => { this.removePlot(); } });
      }
      if (iconAlias === "filter") {
        icons.push({ icon: faFilter, action: () => { this.selectItemIds(); } });
      }
      if (iconAlias === "add") {
        icons.push({ icon: faPlus, action: () => { this.addPlot(); } });
      }
    });
  }

  updateHeader() {
    this.addTitle();
    this.addIcons();
  }

  // ---- Item selection modal ----
  selectItemIds() {
    this.plotInteractionController?.openItemSelector(this);
  }

  // ---- Add new filter plot flow ----
  addPlot() {
    this.plotInteractionController?.openFilterPlotSelector(this);
  }

  removePlot() {
    const updateBoxes = this.plotGroupEvents?.boxes?.update || this.boardEvents?.boxes?.update;
    if (updateBoxes) {
      updateBoxes.state = { boxesToAdd: [], boxesToRemove: [this.boxId] };
    }
  }

  // ---- Data fetching ----
  async getData() {
    if (this.removed || !this.fetchData || !this.fetchDataNow) {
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
    const isCurrent = () => !request.signal.aborted && !this.fetchDataNow && !this.removed;
    try {
      const { derivedData, dimensions } = this.contextState ?? {};
      const selection = this.itemSelection;
      const source = selection?.source === this.fetchData ? selection.snapshot() : this.fetchData;
      const options = { ...source, signal: request.signal };
      if (this.derivedDataStore) {
        options.derivedDataName = this.derivedDataStore.name;
      }
      const requestState = { ...this.requestState };
      const result = await fetchPlotData(options, derivedData, dimensions, requestState);
      if (!isCurrent()) {
        return false;
      }
      if (result == null || (result.__noUpdate && this.lastData === null)) {
        // A dimension or derived store may not be ready at mount time.
        this.fetchDataNow = true;
        return false;
      }
      this.setFetchError(null);
      if (result.__noUpdate) {
        return true;
      }

      this.requestState = requestState;
      this.data = result;
      this.lastData = result;
      this.newData = true;
      return true;
    } catch (error) {
      if (isCurrent()) {
        this.setFetchError(error);
        request.abort();
      }
      return false;
    } finally {
      if (this._request === request) {
        this._request = null;
        this.fetchingData = false;
      }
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
    const element = globalThis.document?.getElementById(this.id);
    if (element) {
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
  }

  // ---- DOM helpers ----
  addPlotAreaDiv() {
    const container = d3.select(`#${this.id}`);
    container.style("pointer-events", "all");
    container
      .append("div")
      .attr("id", `${this.plotAreaId}`)
      .attr("class", "plot-area")
      .style("position", "absolute")
      .style("top", `${this.plotAreaTop}px`)
      .style("left", `${this.plotAreaLeft}px`)
      .style("width", `${this.plotAreaWidth}px`)
      .style("height", `${this.plotAreaHeight}px`)
      .attr("width", this.plotAreaWidth)
      .attr("height", this.plotAreaHeight)
      .style("pointer-events", "auto");
  }

  addPlotAreaSvg() {
    const container = d3.select(`#${this.id}`);
    container.style("pointer-events", "all");
    container
      .append("svg")
      .attr("id", `${this.plotAreaId}`)
      .attr("class", "plot-area")
      .style("position", "absolute")
      .style("top", `${this.plotAreaTop}px`)
      .style("left", `${this.plotAreaLeft}px`)
      .style("width", `${this.plotAreaWidth}px`)
      .style("height", `${this.plotAreaHeight}px`)
      .style("overflow", "visible")
      .attr("width", this.plotAreaWidth)
      .attr("height", this.plotAreaHeight)
      .style("pointer-events", "auto");
  }

  updatePlotAreaSize() {
    const container = d3.select(`#${this.id}`);
    const plotArea = container.select(".plot-area");
    if (plotArea.empty()) return;
    plotArea
      .style("top", `${this.plotAreaTop}px`)
      .style("left", `${this.plotAreaLeft}px`)
      .style("width", `${this.plotAreaWidth}px`)
      .style("height", `${this.plotAreaHeight}px`)
      .attr("width", this.plotAreaWidth)
      .attr("height", this.plotAreaHeight);
  }

  get plotAreaSel() {
    return d3.select(`#${this.plotAreaId}`);
  }

  // ---- Subscription helpers ----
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
    this.subscriptions = this.subscriptions.filter((sub) => {
      if (sub.key !== key) {
        return true;
      }
      sub.observable.unsubscribeById(sub.id);
      return false;
    });
  }

  unsubscribe(observable, id) {
    observable.unsubscribeById(id);
    this.subscriptions = this.subscriptions.filter(
      (sub) => sub.observable !== observable || sub.id !== id
    );
  }

  removeSubscriptions() {
    this.subscriptions.forEach((sub) => {
      sub.observable.unsubscribeById(sub.id);
    });
    this.subscriptions = [];
  }

  remove() {
    this.removed = true;
    this._request?.abort();
    if (this._pendingFrame !== null) {
      cancelAnimationFrame(this._pendingFrame);
      this._pendingFrame = null;
    }
    this.removeSubscriptions();
    this._onHighlight = null;
    this.highlightFilter = null;
    this.filter = null;
    this.derivedDataStore = null;
  }
}

export { Plot };
