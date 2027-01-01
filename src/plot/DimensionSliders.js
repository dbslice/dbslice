// Display one range input for each configured shared dimension.
//
// DimensionSliders keeps a dimension's live value across resizes and releases
// subscriptions when replacement data drops a slider.

import { Plot } from "./Plot.js";
import { commonLayout, emptyState, margin, nonblank } from "./plotSchema.js";

export const type = "DimensionSliders";

export function sliderSpec(sliders) {
  return {
    type,
    position: { width: 224, height: 32 + 26 * sliders.length },
    data: { sliders },
  };
}

const slider = {
  type: "object",
  additionalProperties: false,
  required: ["dimensionName"],
  properties: {
    dimensionName: nonblank,
    min: { type: "number" },
    max: { type: "number" },
    step: { type: "number", exclusiveMinimum: 0 },
    value: { type: "number" },
  },
};

export const schema = {
  data: {
    type: "object",
    additionalProperties: false,
    required: ["sliders"],
    properties: { sliders: { type: "array", items: slider } },
  },
  layout: {
    type: "object",
    additionalProperties: false,
    properties: { ...commonLayout, margin },
  },
  state: emptyState,
};

export function prepareInputs(inputs) {
  const { data } = inputs;
  const names = new Set();
  for (const { dimensionName, min = 0, max = 1, value = min } of data.sliders) {
    if (names.has(dimensionName) || min >= max || value < min || value > max) {
      throw new TypeError(`Invalid range, value or repeated slider for "${dimensionName}".`);
    }
    names.add(dimensionName);
  }
  return inputs;
}

class DimensionSliders extends Plot {
  static componentType = type;

  constructor(options = {}) {
    options.layout ??= {};
    options.layout.margin ??= { top: 5, right: 5, bottom: 5, left: 5 };
    super(options);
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
    super.initBindings();
    this.syncSliders();
  }

  syncSliders() {
    const previousByName = new Map();
    for (const slider of this.sliders) {
      previousByName.set(slider.dimensionName, slider);
    }

    const slidersByName = new Map();
    const initialValues = new Map();
    for (const config of this.data?.sliders ?? []) {
      const name = config.dimensionName || "dim1";
      if (slidersByName.has(name)) {
        continue;
      }

      const slider = previousByName.get(name) ?? { dimensionName: name, brushing: false };
      slider.min = config.min ?? 0;
      slider.max = config.max ?? 1;
      slider.step = config.step ?? 0.01;
      slidersByName.set(name, slider);
      initialValues.set(name, config.value ?? slider.min);
    }

    for (const [name, slider] of previousByName) {
      if (!slidersByName.has(name)) {
        slider.input?.on(".slider", null);
        slider.row?.remove();
      }
    }

    // Reordering sliders or changing their limits keeps the same objects and subscriptions.
    this.sliders = [...slidersByName.values()];
    const sameDimensions = previousByName.size === slidersByName.size
      && this.sliders.every((slider) => previousByName.has(slider.dimensionName));
    if (sameDimensions) {
      return;
    }

    const values = this.bindDimensions({
      role: "sliders",
      names: slidersByName.keys(),
      initialValues,
      onChange(name, { value }) {
        const slider = slidersByName.get(name);
        slider.value = value;
        slider.input?.property("value", value);
        slider.valueLabel?.text(value);
      },
    });
    for (const [name, slider] of slidersByName) {
      slider.value = values.get(name);
    }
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
      .style("user-select", "auto");

    slider.input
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

export { DimensionSliders, DimensionSliders as Component };
