// Build two viewer groups through Add plot and reopen their shared session.
// Read the synthetic model vertices so a stale GLB cannot pass on slider values alone.

import assert from "node:assert/strict";
import { test } from "node:test";
import { syntheticSnapshots } from "../plot-tests/session-spec/synthetic-snapshots.mjs";
import { openPage } from "./fixtures.mjs";

async function openComparison(t, { sourceDefaults = {}, plots = [] } = {}) {
  const { source, assets } = syntheticSnapshots();
  const page = await openPage(t, "/build/obsidian/manifest.json");
  await page.setContent("<!doctype html><main></main>");
  await page.addStyleTag({ path: "src/style/dbslice.css" });
  await page.route("**/test/items/*/*.glb", route => {
    const path = new URL(route.request().url()).pathname.replace("/test/", "./");
    return route.fulfill({ body: assets[path], contentType: "model/gltf-binary" });
  });
  const study = await page.evaluateHandle(async ({ source, plots }) => {
    const { Context } = await import("/build/dbslice.js");
    let context;
    let board;
    async function mount(spec) {
      context?.dispose();
      context = new Context();
      [board] = await context.addSessionFromSpec(spec, {
        async readAsset(url, signal) {
          const response = await fetch("/test/" + url, { signal });
          return url.endsWith(".glb") ? response.arrayBuffer() : response.json();
        },
      });
      board.make(document.querySelector("main"));
    }
    const criterion = value => ({ property: "Average f", range: [value, value] });
    await mount({
      datasets: [{ id: "runs", url: "./metaData.json", sources: [source] }],
      filters: [{ id: "cases", datasetId: "runs", state: [criterion(0.71)] }],
      boards: [{ id: "comparison", position: { width: 1200, height: 700 }, plots }],
    });
    return {
      save: () => context.toSpec(),
      reopen: () => mount(context.toSpec()),
      select(value) {
        const filter = context.getFilter("cases");
        filter.prepareState([criterion(value)], { replace: true })();
      },
      showing(timeBinding, id, time, station) {
        const group = board.boxes.find(box =>
          box.component.ctrl?.data.dimensions?.time === timeBinding
        );
        const viewers = group?.boxes.filter(box => box.component.componentType === "GLTFViewer");
        if (viewers?.length !== 1 || viewers[0].component.itemId !== id) {
          return false;
        }
        const mesh = viewers[0].component.modelRoot?.children[0];
        const xyz = mesh?.geometry.attributes.position;
        return xyz?.getX(2) === Math.fround(0.8 * (time - 0.5)) &&
          xyz.getY(1) === Math.fround(0.96 * (station - 0.5));
      },
    };
  }, { source: { ...source, ...sourceDefaults }, plots });

  const dialog = page.getByRole("dialog");
  const field = name => dialog.getByLabel(name, { exact: true });
  const submit = dialog.getByRole("button", { name: "Add plot" });
  async function chooseSnapshots() {
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Add plot" }).click();
    await dialog.locator("select[name=result]").selectOption({ label: source.title });
  }
  return { page, study, field, submit, chooseSnapshots };
}

// Select the third case (Average f = 0.95) and leave the brush active.
async function holdThirdCaseBrush(page) {
  const area = await page.locator(".gbrush .overlay").boundingBox();
  const y = area.y + area.height / 2;
  await page.mouse.move(area.x + area.width * 0.56, y);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.76, y, { steps: 4 });
}

test("viewer groups share station, keep separate times and restore pinned cases", async t => {
  const { page, study, field, submit, chooseSnapshots } = await openComparison(t);
  await chooseSnapshots();
  await field("time binding").selectOption("new");
  await field("time control name").fill("timeA");
  await field("station binding").selectOption("new");
  await field("station control name").fill("station");
  await page.getByRole("combobox", { name: "Brush updates" }).selectOption("live");
  await submit.click();

  await chooseSnapshots();
  await field("time binding").selectOption("new");
  await field("time control name").fill("timeA");
  assert.ok(await submit.isDisabled());
  await field("time control name").fill("timeB");
  await field("time value").fill("1");
  await field("station binding").selectOption("shared:station");
  await submit.click();

  const slider = name => page.getByRole("slider", { name, exact: true });
  const first = page.locator(".board > .board-box").filter({ has: slider("timeA") });
  const pin = first.getByRole("button", { name: "Pin cases" });
  async function check(timeA, stationA, caseA, caseB, stationB = stationA) {
    await page.waitForFunction(({ study, timeA, stationA, stationB, caseA, caseB }) => {
      return study.showing("timeA", caseA, timeA, stationA) &&
        study.showing("timeB", caseB, 1, stationB);
    }, { study, timeA, stationA, stationB, caseA, caseB });
  }

  await check(0, 0, "item_00", "item_00");
  await slider("timeA").press("ArrowRight");
  await check(0.5, 0, "item_00", "item_00");
  await slider("station").first().press("End");
  await check(0.5, 1, "item_00", "item_00");
  assert.equal(await slider("station").nth(1).inputValue(), "1");

  await pin.click();
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  await study.evaluate(f => f.select(0.83));
  await check(0.5, 1, "item_00", "item_01");
  await page.getByRole("button", { name: "Add plot" }).click();
  await page.locator("select[name=property]").selectOption("Average f");
  await submit.click();
  await study.evaluate(f => f.reopen());
  await check(0.5, 1, "item_00", "item_01");
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  // Brush the third case in the reopened histogram, then change both stations.
  await holdThirdCaseBrush(page);
  await page.mouse.up();
  await check(0.5, 1, "item_00", "item_02");
  // The pinned group still previews station changes. The other group waits
  // for release, even when its own slider is the one being dragged.
  const station = await slider("station").last().boundingBox();
  const y = station.y + station.height / 2;
  await page.mouse.move(station.x + station.width - 7, y);
  await page.mouse.down();
  await page.mouse.move(station.x + 7, y, { steps: 4 });
  await check(0.5, 0, "item_00", "item_02", 1);
  await page.mouse.up();
  await check(0.5, 0, "item_00", "item_02");
  await pin.click();
  assert.equal(await pin.getAttribute("aria-pressed"), "false");
  await check(0.5, 0, "item_02", "item_02");
});

test("a group can defer live source updates until brush release after reopening", async t => {
  const group = time => ({
    type: "PlotGroup",
    data: { filterId: "cases" },
    ctrl: {
      type: "GLTFViewer",
      data: { sourceId: "snapshots", dimensions: { time, station: 0 } },
    },
  });
  const { page, study } = await openComparison(t, {
    sourceDefaults: { updateDuringBrushing: true },
    plots: [
      group(0),
      { ...group(1), layout: { updateDuringBrushing: false } },
      { type: "MetaDataHistogram", data: { filterId: "cases", property: "Average f" } },
    ],
  });
  async function check(live, deferred) {
    await page.waitForFunction(({ study, live, deferred }) => {
      return study.showing(0, live, 0, 0) && study.showing(1, deferred, 1, 0);
    }, { study, live, deferred });
  }

  await check("item_00", "item_00");
  await study.evaluate(f => f.reopen());
  await check("item_00", "item_00");
  await holdThirdCaseBrush(page);
  await check("item_02", "item_00");
  await page.mouse.up();
  await check("item_02", "item_02");
});

test("fixed values resolve the selected snapshot without creating controls", async t => {
  const { page, study, field, submit, chooseSnapshots } = await openComparison(t);
  await chooseSnapshots();
  assert.equal(await field("time binding").inputValue(), "fixed");
  await field("time value").fill("0.25");
  assert.ok(await submit.isDisabled());
  await field("time value").fill("0.5");
  await field("station value").fill("1");
  await submit.click();
  await page.waitForFunction(f => f.showing(0.5, "item_00", 0.5, 1), study);
  const saved = await study.evaluate(f => f.save());
  assert.deepEqual(saved.boards[0].plots[0].ctrl.data.dimensions, { time: 0.5, station: 1 });
  assert.deepEqual(saved.dimensions ?? [], []);
  assert.equal(await page.getByRole("slider").count(), 0);
});
