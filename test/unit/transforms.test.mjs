// Exercise the public transform lookup and each source used by fetchPlotData.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { fetchPlotData } from "../../src/core/model/fetchPlotData.js";
import { getDataFilterFunc } from "../../src/filters/getDataFilterFunc.js";

function fixture(name) {
  const url = new URL(`../data/smoke/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8"));
}

test("line data, IDs, labels and colour keys use the same snapshot", async (t) => {
  const { data } = fixture("metaData.json");
  const selected = [data[0], data[3], data[1]];
  const request = {
    urlTemplate: "${itemId}/line.json",
    itemIds: selected.map((row) => row.itemId),
    maxItems: 2,
    dataFilterType: "lineSeriesFromLines",
    dataFilterConfig: {
      itemLabels: selected.map((row) => row.label),
      cPropertyValues: selected.map((row) => row["Simulation type"]),
    },
  };

  const pending = new Map();
  t.mock.method(globalThis, "fetch", (url) => {
    return new Promise((resolve) => pending.set(url, resolve));
  });

  const result = fetchPlotData(request);
  request.itemIds.reverse();
  request.dataFilterConfig.itemLabels.reverse();
  request.dataFilterConfig.cPropertyValues = [];
  assert.deepEqual([...pending.keys()], ["item_00/line.json", "item_03/line.json"]);
  for (const [url, resolve] of [...pending].reverse()) {
    resolve(Response.json(fixture(url)));
  }

  const { series } = await result;
  assert.deepEqual(series, [
    {
      itemId: "item_00",
      label: "Laminar baseline",
      cKey: "Laminar",
      data: fixture("item_00/line.json"),
    },
    {
      itemId: "item_03",
      label: "Turbulent improved",
      cKey: "Turbulent",
      data: fixture("item_03/line.json"),
    },
  ]);
  assert.deepEqual(await fetchPlotData({ ...request, itemIds: [] }), { series: [] });
});

test("CSV and time-snapshot transforms retain field choices and metadata", async (t) => {
  const config = {
    xProperty: "time",
    yProperty: "force",
    itemLabels: ["Baseline"],
    cPropertyValues: ["Laminar"],
  };
  const request = {
    itemIds: ["a"],
    urlTemplate: "${itemId}.csv",
    csv: true,
    dataFilterType: "lineSeriesFromCsv",
    dataFilterConfig: config,
  };
  let csv = "ignored,force,time\n2,8,7";
  t.mock.method(globalThis, "fetch", async () => new Response(csv));
  const { series } = await fetchPlotData(request);
  assert.deepEqual(series, [
    { itemId: "a", label: "Baseline", cKey: "Laminar", data: [{ x: 7, y: 8 }] },
  ]);

  csv = "2,1,force\n5,4,8";
  request.dataFilterType = "lineSeriesFromTimeSnapshotCsv";
  const snapshot = await fetchPlotData(request);
  assert.deepEqual(snapshot.series.map((line) => line.label), [
    "Baseline | iStep=1",
    "Baseline | iStep=2",
  ]);
  assert.deepEqual(snapshot.series[0].data, [{ x: 4, y: 8 }]);
  assert.equal(snapshot.series[1].cKey, "Laminar");
});

test("empty tables and multiple timesteps preserve the source item's metadata", () => {
  const itemIds = ["empty", 0, "last"];
  const config = {
    itemLabels: ["Missing", "Reference", "Revised"],
    cPropertyValues: ["unused", 0, "B"],
  };
  const tables = [
    [],
    [{ y: 1, "10": 5, "2": 3 }],
    [{ y: 6, "2": 9 }],
  ];
  const snapshots = getDataFilterFunc("lineSeriesFromTimeSnapshotCsv");
  const { series } = snapshots(tables, itemIds, config);

  assert.deepEqual(series, [
    { itemId: 0, label: "Reference | iStep=2", cKey: 0, data: [{ x: 3, y: 1 }] },
    { itemId: 0, label: "Reference | iStep=10", cKey: 0, data: [{ x: 5, y: 1 }] },
    { itemId: "last", label: "Revised | iStep=2", cKey: "B", data: [{ x: 9, y: 6 }] },
  ]);

  const fromCsv = getDataFilterFunc("lineSeriesFromCsv");
  const csv = fromCsv([[], "x,y\n3,1"], itemIds, config);
  assert.deepEqual(csv.series, [
    { itemId: 0, label: "Reference", cKey: 0, data: [{ x: 3, y: 1 }] },
  ]);
});

test("one CSV URL provides one series, including text preprocessing options", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("# note\nx y\n3  4"));
  const result = await fetchPlotData({
    url: "table.txt",
    text: true,
    dataFilterType: "lineSeriesFromCsv",
    dataFilterConfig: { skipCommentLines: true, spaceSeparated: true },
  });
  assert.deepEqual(result.series[0].data, [{ x: 3, y: 4 }]);
});

test("derived cuts retain original item IDs and use the segment-joining option", async () => {
  const data = [{ itemId: "item_00", data: [[[2, 9], [1, 7]]] }];
  const request = {
    derivedDataName: "cut",
    dataFilterType: "lineSeriesFromDerivedData",
    dataFilterConfig: { joinSegments: true },
  };
  const result = await fetchPlotData(request, [{ name: "cut", data }]);
  assert.deepEqual(result.series[0].data, [{ x: 1, y: 7 }, { x: 2, y: 9 }]);
  assert.equal(result.series[0].itemId, "item_00");
  const fromCut = getDataFilterFunc(request.dataFilterType);
  assert.deepEqual(fromCut(data, null, request.dataFilterConfig), result);
});

test("the retired threeMeshFromStruct filter reports an error before fetching", async (t) => {
  const request = { url: "surface", dataFilterType: "threeMeshFromStruct" };
  const read = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const message = /threeMeshFromStruct.*removed/;
  assert.throws(() => getDataFilterFunc(request.dataFilterType), message);
  await assert.rejects(fetchPlotData(request), message);
  assert.equal(read.mock.callCount(), 0);
});

test("mesh components retry failed reads and cache successful bytes outside config", async (t) => {
  const config = {
    fixedData: [
      Object.freeze({ name: "vertices", url: "vertices", buffer: true }),
      Object.freeze({ name: "indices", data: new Uint8Array([2]).buffer }),
    ],
  };
  const request = {
    url: "values",
    buffer: true,
    dataFilterType: "triMeshFromComponents",
    dataFilterConfig: config,
  };
  let vertexReads = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === "vertices") {
      vertexReads++;
      if (vertexReads === 1) {
        return new Response(null, { status: 404 });
      }
      return new Response(new Uint8Array([1]));
    }
    return new Response(new Uint8Array([3]));
  });

  await assert.rejects(fetchPlotData(request), /vertices: 404/);
  const combined = await fetchPlotData(request);
  assert.deepEqual([...new Uint8Array(combined)], [1, 2, 3]);
  const combine = getDataFilterFunc(request.dataFilterType);
  const direct = await combine(new Uint8Array([4]).buffer, config);
  assert.deepEqual([...new Uint8Array(direct)], [1, 2, 4]);
  assert.equal(vertexReads, 2);
});

test("public positional calls and custom callbacks keep their contracts", async () => {
  const ids = ["item_00"];
  const config = { itemLabels: ["Baseline"] };
  const payload = [[{ x: 0, y: 1 }]];
  const fromLines = getDataFilterFunc("lineSeriesFromLines");
  const expected = fromLines(payload, ids, config);
  assert.equal(expected.series[0].label, "Baseline");
  assert.deepEqual(fromLines(payload, { itemsOnPlot: ids, config }), expected);

  const request = {
    urlTemplate: "${itemId}.gltf",
    itemIds: ids,
    dataMode: "url",
    dataFilterConfig: config,
    dataFilterType: "lineSeriesFromLines",
    dataFilterFunc: (data, items, options) => [data, items, options],
    formatDataFunc: (data, context) => [data, context],
  };
  const file = { itemId: "item_00", url: "item_00.gltf" };
  assert.deepEqual(await fetchPlotData(request), [file, { itemsOnPlot: ids, config }]);
  delete request.formatDataFunc;
  assert.deepEqual(await fetchPlotData(request), [file, ids, config]);
});

test("dimension URL reuse follows successful decoding and transformation per plot", async (t) => {
  const settings = Object.freeze({
    dimensionNames: ["t"],
    urlTemplate: "time-${indx0}.json",
    offsets: [1],
    multipliers: [2],
    snaps: [true],
    steps: [2],
    min: [0],
    max: [6],
  });
  const request = Object.freeze({
    getUrlFromDimensions: settings,
    dataFilterFunc: async (data) => {
      if (data.error) {
        throw new Error("failed transform");
      }
      return data;
    },
  });
  const state = {};
  const dimensions = [{ name: "t", state: { value: 1 } }];
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    if (calls.length === 1) {
      return new Response(null, { status: 404 });
    }
    return Response.json({ error: calls.length === 2 });
  });

  assert.equal(await fetchPlotData(request, [], [], state), undefined);
  await assert.rejects(fetchPlotData(request, [], dimensions, state), /404/);
  await assert.rejects(fetchPlotData(request, [], dimensions, state), /failed transform/);
  assert.deepEqual(state, {});
  assert.deepEqual(await fetchPlotData(request, [], dimensions, state), { error: false });
  assert.equal(state.lastUrl, "time-4.json");
  dimensions[0].state.value = 1.2;
  assert.deepEqual(await fetchPlotData(request, [], dimensions, state), { __noUpdate: true });
  assert.equal(calls.length, 3);

  assert.deepEqual(await fetchPlotData(request, [], dimensions, {}), { error: false });
  dimensions[0].state.value = 9;
  const urlMode = { ...request, dataMode: "url" };
  assert.deepEqual(await fetchPlotData(urlMode, [], dimensions, state), { url: "time-6.json" });
  assert.equal(state.lastUrl, "time-6.json");
  assert.equal(calls.length, 4);
});
