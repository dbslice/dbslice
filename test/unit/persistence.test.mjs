// Exercise the saved component contract without a renderer or a network.
//
// Read the source modules through the installed board-box package. Browser tests
// separately exercise the bundled editor, including the board download button.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createBoxFromJson } from "../../src/core/composition/createBoxFromJson.js";
import { createFilterPlot, filterPlots } from "../../src/plot/filterPlots.js";
import { Box } from "../../src/core/Box.js";
import { getPlotClasses, getPlotDefinition } from "../../src/plot/getComponentFromType.js";
import { SvgPlotBase } from "../../src/plot/SvgPlotBase.js";
import { readTM3 } from "../../src/plot/TriMesh3D.js";

test("every registered plot type can reopen its declaration without mounting", () => {
  for (const PlotClass of getPlotClasses()) {
    const type = PlotClass.componentType;
    assert.ok(type, PlotClass.name);
    assert.equal(new PlotClass().toJson().type, type);
    const box = createBoxFromJson({ component: { type, layout: { title: type } } });
    const saved = JSON.parse(JSON.stringify(box.toJson()));
    const restored = createBoxFromJson(saved);
    assert.equal(restored.component.constructor, PlotClass);
    assert.equal(restored.component.componentType, type);
    assert.deepEqual(JSON.parse(JSON.stringify(restored.toJson())), saved);
  }
});

test("plots added from the filter menu reopen as the same class", () => {
  const properties = {
    Histogram: { property: "x" },
    "Bar chart": { property: "tag" },
    "Scatter plot": { xProperty: "x", yProperty: "y", cProperty: "tag" },
    "Rank correlation": { inputProperties: ["x"], outputProperty: "y" },
    "Metadata table": {},
    Buttons: { property: "tag" },
  };
  assert.deepEqual(filterPlots.map(entry => entry.name), Object.keys(properties));
  for (const entry of filterPlots) {
    const component = createFilterPlot(entry, "filter-0", properties[entry.name]);
    assert.equal(getPlotDefinition(component.toSpec().type), entry.definition);
    const box = new Box({ component });
    const restored = createBoxFromJson(box.toJson());
    assert.equal(restored.component.constructor, box.component.constructor);
  }
});

test("a new plot saves its declared type and refuses to write a missing type", () => {
  class Profile extends SvgPlotBase {
    static componentType = "ProfilePlot";
  }
  class CustomPlot extends SvgPlotBase {}

  assert.equal(new Profile().toJson().type, "ProfilePlot");
  assert.equal(new CustomPlot({ type: "Custom" }).toJson().type, "Custom");
  assert.equal(new CustomPlot({ componentType: "Legacy" }).toJson().type, "Legacy");
  assert.throws(() => new CustomPlot().toJson(), /componentType/);
});

test("a rebound derived source saves its name without the rows or observers", () => {
  const fetchData = { derivedDataName: "first", dataFilterType: "lineSeriesFromDerivedData" };
  const plot = createBoxFromJson({ component: { type: "LineSeries", fetchData } }).component;
  const store = { name: "second", data: [{ itemId: "live" }] };
  plot.sharedStateByAncestorId = { context: { state: { derivedData: [store] } } };
  plot.bindDerivedData({ name: "second" });
  const saved = plot.toJson();
  assert.deepEqual(saved.fetchData, { ...fetchData, derivedDataName: "second" });
  assert.equal(saved.data, null);
  assert.equal(plot.fetchData.derivedDataName, "first");
});

test("plot descriptions detach their inputs and exclude pending and completed request state", () => {
  const component = {
    type: "LineSeries",
    itemId: 0,
    layout: { icons: ["filter"], cuts: [{ type: "x", dimensionName: "a", value: 0 }] },
    data: { name: "input" },
    fetchData: {
      getUrlFromDimensions: { dimensionNames: ["a"], urlTemplate: "/cut/${indx0}.json" },
      dataFilterType: "lineSeriesFromLines",
    },
  };
  const input = structuredClone(component);
  const plot = createBoxFromJson({ component }).component;
  const saved = plot.toJson();
  assert.deepEqual(component, input);
  assert.equal(saved.itemId, 0);

  // A cycle in a request, scene or fetched result must be unreachable from the export.
  plot._request = { plot };
  plot.fetchingData = true;
  assert.deepEqual(plot.toJson(), saved);
  plot.fetchingData = false;
  plot.requestState.lastUrl = "/cut/3.json";
  plot.data = { plot };
  plot.lastData = plot.data;
  plot.scene = { plot };
  plot.subscriptions.push({ observer: plot });
  assert.deepEqual(plot.toJson(), saved);

  plot.layout.cuts[0].value = 3;
  plot.fetchData.getUrlFromDimensions.dimensionNames[0] = "b";
  assert.deepEqual(saved.layout.cuts, input.layout.cuts);
  assert.deepEqual(saved.fetchData, input.fetchData);
  assert.deepEqual(saved.data, input.data);
});

test("inline TM3 and fixed geometry bytes survive a JSON file without fetching", () => {
  // The stack is larger than a single Base64 block and has a partial final block.
  const data = new Uint8Array(readFileSync("test/data/item_00/f_planes_all_x.tm3")).buffer;
  const box = createBoxFromJson({ component: { type: "TriMesh3D", data } });
  const saved = JSON.parse(JSON.stringify(box.toJson()));
  const mesh = createBoxFromJson(saved).component;
  assert.notEqual(mesh.data, data);
  assert.deepEqual(mesh.data, data);
  const tm3 = readTM3(mesh.data);
  assert.equal(tm3.nSurfs, 3);
  assert.equal(tm3.getSurface(0, 2).vertices[0], 1);

  const fixedData = [{ name: "indices", data: new Uint8Array([1, 2, 3, 0]).buffer }];
  const fetchData = { url: "/values", dataFilterConfig: { fixedData } };
  const source = createBoxFromJson({ component: { type: "TriMesh3D", fetchData } });
  const reopened = createBoxFromJson(JSON.parse(JSON.stringify(source.toJson())));
  assert.deepEqual(reopened.component.fetchData, fetchData);
});

test("an unsupported type or callback fails explicitly instead of losing a plot setting", () => {
  assert.throws(() => createBoxFromJson({ component: { type: "constructor" } }), /Unknown plot/);
  const ctrl = { type: "UnknownViewer" };
  assert.throws(() => createBoxFromJson({ component: { type: "PlotGroup", ctrl } }), /UnknownViewer/);
  const fetchData = { url: "/lines", dataFilterFunc: (lines) => lines };
  const box = createBoxFromJson({ component: { type: "LineSeries", fetchData } });
  assert.equal(box.component.fetchData.dataFilterFunc, fetchData.dataFilterFunc);
  assert.throws(() => box.toJson(), /LineSeries.dataFilterFunc/);
});
