// Display one range input for each configured shared dimension.
//
// DimensionSliders keeps a dimension's live value across resizes and releases
// subscriptions when replacement data drops a slider.

import { Plot } from "./Plot.js";

class DimensionSliders extends Plot {
  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 5, bottom: 5, left: 5 };
    super(options);
    this.componentType = "DimensionSliders";
    this.sliders = [];
  }

  createPlotArea() {
    this.addPlotAreaDiv();
    this.container = this.plotAreaSel.append("div")
      .attr("class", "sliders-container")
      .style("width", "100%")
      .style("pointer-events", "auto");
  }

  initBindings() {
    this.syncSliders();
  }

  syncSliders() {
    const previous = new Map(this.sliders.map((slider) => [slider.dimensionName, slider]));
    const current = new Map();
    for (const config of this.data?.sliders ?? []) {
      const name = config.dimensionName || "dim1";
      if (current.has(name)) {
        continue;
      }
      const slider = previous.get(name) ?? this.bindSlider(name, config.value ?? 0);
      previous.delete(name);
      slider.min = config.min ?? 0;
      slider.max = config.max ?? 1;
      slider.step = config.step ?? 0.01;
      current.set(name, slider);
    }

    for (const slider of previous.values()) {
      if (slider.dimension) {
        this.unsubscribe(slider.dimension, slider.subscriptionId);
      }
      slider.input?.on(".slider", null);
      slider.row?.remove();
    }
    this.sliders = [...current.values()];
  }

  bindSlider(dimensionName, initialValue) {
    const dimensions = this.contextState?.dimensions;
    const create = this.contextEvents?.dimensions?.create;
    let dimension = dimensions?.find((d) => d.name === dimensionName);
    if (create && dimension?.state?.value == null) {
      create.state = { name: dimensionName, value: initialValue };
      dimension = dimensions?.find((d) => d.name === dimensionName);
    }

    const slider = {
      dimensionName,
      dimension,
      value: dimension?.state?.value ?? initialValue,
      brushing: false,
    };
    if (dimension) {
      slider.subscriptionId = this.subscribe(dimension, ({ value }) => {
        slider.value = value;
        slider.input?.property("value", value);
        slider.valueLabel?.text(value);
      });
    }
    return slider;
  }

  updateContent() {
    this.syncSliders();
    const container = this.container.node();
    this.sliders.forEach((slider, index) => {
      if (!slider.row) {
        this.addSlider(slider);
      }
      const row = slider.row.node();
      if (container.children[index] !== row) {
        container.insertBefore(row, container.children[index]);
      }
      slider.input
        .attr("id", `${this.id}-slider-${index}`)
        .attr("min", slider.min)
        .attr("max", slider.max)
        .attr("step", slider.step)
        .property("value", slider.value);
      slider.valueLabel.text(slider.value);
    });
  }

  addSlider(slider) {
    slider.row = this.container.append("div")
      .attr("class", "dim-slider-container")
      .style("width", "100%")
      .style("display", "flex")
      .style("align-items", "center");
    slider.row.append("span")
      .attr("class", "dim-slider-title")
      .text(slider.dimensionName)
      .style("flex", "1")
      .style("margin-right", "5px");
    slider.input = slider.row.append("input")
      .attr("class", "dim-slider")
      .attr("type", "range")
      .attr("aria-label", slider.dimensionName)
      .style("flex", "2")
      .style("user-select", "auto")
      .on("pointerdown.slider mousedown.slider", (event) => {
        event.stopPropagation();
        slider.brushing = true;
      })
      .on("input.slider", (event) => {
        slider.value = +event.target.value;
        slider.valueLabel.text(slider.value);
        this.publishValue(slider);
      })
      .on("pointerup.slider pointercancel.slider", () => {
        slider.brushing = false;
        this.publishValue(slider);
      });
    slider.valueLabel = slider.row.append("span")
      .attr("class", "dim-slider-value")
      .style("margin-left", "5px")
      .style("min-width", "50px");
  }

  publishValue(slider) {
    const setDimension = this.contextEvents?.dimensions?.set;
    if (setDimension) {
      setDimension.state = {
        name: slider.dimensionName,
        dimensionState: { value: slider.value, brushing: slider.brushing },
      };
    }
  }

  remove() {
    for (const slider of this.sliders) {
      slider.input?.on(".slider", null);
    }
    this.sliders = [];
    this.container = null;
    super.remove();
  }
}

export { DimensionSliders };
