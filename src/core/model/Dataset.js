// Prepare metadata rows for plots and linked filters.
//
// Dataset loads CSV or JSON, assigns optional IDs and labels, and records
// the categories and numerical bounds of the rows retained for analysis.

import * as d3 from "d3v7";
import { Filter } from "./Filter.js";

class Dataset {
  constructor(options) {
    if (!options) {
      options = {};
    }

    this.name = options.name || "dataset";
    this.url = options.url;
    this.csv = options.csv ?? false;
    this.data = options.data ?? null;

    this.metaDataFilter = options.metaDataFilter ?? false;
    this.metaDataFilterKey = options.metaDataFilterKey ?? null;
    this.metaDataFilterValue = options.metaDataFilterValue ?? null;
    this.categoricalProperties = options.categoricalProperties ?? [];
    this.continuousProperties = options.continuousProperties ?? [];
    this.generateItemIds = options.generateItemIds ?? false;
    this.setLabelstoItemIds = options.setLabelstoItemIds ?? false;
    this.autoDetectProperties = options.autoDetectProperties ?? true;

    // Sessions can supply the field list directly or alongside a generation flag.
    if (Array.isArray(options.generateLabelsFromMetaData)) {
      this.labelFields = options.generateLabelsFromMetaData;
    } else {
      this.labelFields = Array.isArray(options.labelFields) ? options.labelFields : null;
    }
    this.generateLabelsFromMetaData = !!options.generateLabelsFromMetaData || !!this.labelFields;

    this.discardRowsWithUndefinedValues = options.discardRowsWithUndefinedValues ?? false;
    this.itemIdRoot = options.itemIdRoot ?? "item";
    this.itemIdFormat = options.itemIdFormat ?? "04";
    this.availablePlots = options.availablePlots ?? [];
    this.header = null;
  }

  applyOptions() {
    if (!this.data) {
      return;
    }

    // The retained rows determine the property types, generated IDs and bounds.
    if (this.metaDataFilter) {
      this.filterRaw();
    }
    if (
      this.autoDetectProperties &&
      this.categoricalProperties.length === 0 &&
      this.continuousProperties.length === 0
    ) {
      this.autoDetect();
    }

    if (this.generateItemIds) {
      this.generateIds();
    }
    if (this.setLabelstoItemIds) {
      this.setLabelstoIds();
    }
    if (this.generateLabelsFromMetaData && this.labelFields) {
      this.generateLabelsFromData();
    }

    this.getUniqueValuesAndExtents();
  }

  async fetchData() {
    const discardRowsWithUndefinedValues = this.discardRowsWithUndefinedValues;
    if (!this.csv) {
      const response = await fetch(this.url);
      if (!response.ok) {
        throw new Error(`Failed to fetch dataset: ${response.status} ${response.statusText}`);
      }

      // JSON may be an array of rows or a data object with a property header.
      const metadata = await response.json();
      this.header = metadata.header || null;
      if (this.header) {
        const categorical = this.header.categoricalProperties || this.header.metaDataProperties;
        const continuous = this.header.continuousProperties || this.header.dataProperties;
        if (categorical?.length) {
          this.categoricalProperties = [...categorical];
        }
        if (continuous?.length) {
          this.continuousProperties = [...continuous];
        }
      }
      this.data = metadata.data || metadata;
    } else {
      const rows = await d3.csv(this.url, parseCsvRow);
      this.data = rows;
    }
    this.applyOptions();

    function parseCsvRow(row) {
      if (discardRowsWithUndefinedValues && Object.values(row).includes(undefined)) {
        return;
      }
      return d3.autoType(row);
    }
  }

  filterRaw() {
    this.data = this.data.filter((row) => row[this.metaDataFilterKey] == this.metaDataFilterValue);
  }

  /** Infer property types from the first retained row, before generating IDs or labels. */
  autoDetect() {
    Object.entries(this.data[0]).forEach(([property, value]) => {
      if (typeof value === "string") {
        this.categoricalProperties.push(property);
      }
      if (typeof value === "number") {
        this.continuousProperties.push(property);
      }
    });
  }

  generateIds() {
    const formatIndex = d3.format(this.itemIdFormat);
    this.data.forEach((row, index) => {
      const itemId = this.itemIdRoot + formatIndex(index);
      this.data[index] = { ...row, itemId };
    });
  }

  setLabelstoIds() {
    this.data.forEach((row, index) => {
      this.data[index] = { ...row, label: row.itemId };
    });
  }

  generateLabelsFromData() {
    const fields = this.labelFields || [];
    if (!fields.length) {
      return;
    }

    this.data.forEach((row, index) => {
      let label = "";
      fields.forEach((field) => {
        label += `${row[field]}; `;
      });
      label = label.slice(0, -2);
      this.data[index] = { ...row, label };
    });
  }

  getUniqueValuesAndExtents() {
    const categoricalUniqueValues = {};
    const continuousExtents = {};

    this.categoricalProperties.forEach((property) => {
      const values = this.data.map((row) => row[property]);
      categoricalUniqueValues[property] = Array.from(new Set(values));
    });

    this.continuousProperties.forEach((property) => {
      const values = this.data.map((row) => row[property]);
      continuousExtents[property] = d3.extent(values);
    });

    this.categoricalUniqueValues = categoricalUniqueValues;
    this.continuousExtents = continuousExtents;
  }

  createFilter(options) {
    options = options || {};
    options.data = this.data;
    options.categoricalProperties = this.categoricalProperties;
    options.continuousProperties = this.continuousProperties;
    options.categoricalUniqueValues = this.categoricalUniqueValues;
    options.continuousExtents = this.continuousExtents;
    options.allItemIds = this.data.map((row) => row.itemId);

    const filter = new Filter(options);
    filter.datasetId = this.id;
    return filter;
  }
}

export { Dataset };
