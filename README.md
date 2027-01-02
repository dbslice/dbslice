# dbslice v3

Dbslice v3 is a new implementation of <a href="https://www.dbslice.org">dbslice</a> designed to support the three phases of data visualisation - explore, curate and embed - as <a href="https://www.dbslice.org/static/img/AIAA-2025-dbslice.pdf">described here</a>. 

New features include: 
- infinite canvas - giving the space to explore complex datasets;
- create, resize, zoom and pan on-the-fly;
- multiple datasets, each with multiple filters;
- increased support for extracting derived data (cut lines across multiple surfaces) and visualising it.

Dbslice v3 is under active development. Please visit <a href="https://www.dbslice.org">dbslice.org</a> and sign up to the mailing list to receive news direct to your inbox!

## Development checks

Use Node.js 22 and a local Chrome installation. Set `CHROME_PATH` to a Chromium executable
to override the browser choice. Run `npm ci`, then `npm test`. The suite checks the
architecture, builds the library and integrations, runs unit tests and opens the board,
standalone plots and Markdown examples in isolated browser contexts. Browser requests use repository
files and require no running server.

With Python 3 and NumPy available, `npm test` also converts temporary VTK files and
reads the result through `TriMesh3D`. Set `PYTHON` to select a Python executable.
The converter test reports a skip if the interpreter or NumPy is missing.

Run `npm run test:browser` to exercise an existing build. To try the dashboard
manually, serve the repository root over HTTP and open `/test/index.html`.

## Explore the 61-case compressor sample

Serve the repository root over HTTP and open the
[compressor example](test/plot-tests/compressor/index.html). Select the extracted
`dbslice-ai-sample-data-1.1.0` folder from the
[public release](https://github.com/dbslice/dbslice-ai-sample-data/releases/tag/v1.1.0).
The browser reads the selected files locally. The example can also read the same
study over HTTP when the host serves its contents at `./sample/` next to the
page and the address ends in `index.html?sample`.

At 128 kPa the nine selected cases share a histogram, scatter plot, exit
profiles, 3D models and metadata table. Brush the histogram to narrow the
selection. Pin the profiles or models, then select 144 kPa to compare against
the five cases at that pressure.

The [study reader](integrations/dbsliceAI.js) reads the configuration and
metadata once. It returns a dataset declaration and a host reader for per-case
JSON lines and GLBs. The [session](test/plot-tests/compressor/session.js)
chooses the plots and initial pressure. The [pressure buttons](#metadata-buttons),
charts, models and table occupy four boards that share one Context and filter.
The host controls access to the study directory, including when
reopening a saved session.

## Interactive figures in Markdown

Run `npm run build` after installing the dependencies. Open
[`build/markdown-viewer.html`](build/markdown-viewer.html) directly in a browser.
The editor and its [sample investigation](test/plot-tests/markdown/stator.md)
work offline. The same note opens in [Obsidian with the local plugin](integrations/obsidian/README.md).

1. Choose **All cases** to reveal the second group in the histogram. Drag across
   the gap, then choose **Saved range** to recover the author's 16 cases.
2. Select a category or zoom a profile. Hold Shift while scrolling to zoom
   an embedded plot. In Figure 6, drag to turn the stator and choose
   **Reset view** to restore the opening camera. Each figure in this example
   is independent.
3. Choose **Edit Markdown** to change the prose or a figure's opening state.
   Use **Preview** to check the result. **Save Markdown** downloads a copy you
   can reopen with **Open**. The Markdown stores a relative path to the GLB.
   Keep the [assets directory](test/plot-tests/markdown/assets/) beside the note.
   When reopening in the browser use **Choose attachments** to select `run_190.glb`.
   Obsidian reads it from the vault automatically.
4. **Export HTML** downloads a single interactive file with the current Markdown,
   drawing code, styles and referenced files. The model requires WebGL 2. Temporary
   selections and camera changes leave the source and both downloads unchanged.

To export from the repository root after building, run
`npm run export:html -- test/plot-tests/markdown/stator.md stator.html`.
The viewer renders Markdown with raw HTML and image loading disabled.
Both files contain **all embedded measurements**, including deselected cases.

### Linking plots across a note

Each `dbslice` fence with `"type": "Board"` places an embedded board in the
prose. The note uses the [same session declarations](#one-session-for-a-dashboard-or-an-embedded-page)
as a dashboard. Put shared datasets, filters and dimensions on any board or
in a `Context` fence, which stays hidden in the rendered note.

Copy both blocks into the editor to try it. The histogram opens on two cases.
Choose **All cases** and the third point appears in the scatter plot.

````markdown
```dbslice
{
  "type": "Board",
  "id": "distribution",
  "datasets": [{
    "id": "designs",
    "items": [
      { "itemId": "a", "lean": 5, "loss": 0.03 },
      { "itemId": "b", "lean": 8, "loss": 0.04 },
      { "itemId": "c", "lean": 3, "loss": 0.05 }
    ]
  }],
  "filters": [{ "id": "cases", "datasetId": "designs" }],
  "plots": [{
    "type": "MetaDataHistogram",
    "data": { "filterId": "cases", "property": "loss" },
    "state": { "range": [0.02, 0.04] }
  }]
}
```

How does loss vary with lean?

```dbslice
{
  "type": "Board",
  "id": "comparison",
  "plots": [{
    "type": "MetaDataScatter",
    "data": { "filterId": "cases", "xProperty": "lean", "yProperty": "loss" },
    "layout": { "noAxesAutoScale": true }
  }]
}
```
````

For a larger example, [prepare the linked stator note](integrations/obsidian/README.md#try-linked-boards-in-a-separate-vault).
Its [Context fence](test/plot-tests/obsidian-fixed-boards/Linked.md) comes last.
Each pane has its own selection even if the notes share an attachment.
The browser, exported HTML and Obsidian all use the same note reader.

Replace `items` with `"url": "./assets/cases.json"` to read a local table.
The JSON can contain `items` and matching `series`. Keep attachments in the
note's `assets` folder, up to 8 MiB per file. The offline readers accept direct
JSON and GLB paths. Network URLs, file templates and derived stores require
a different host. Share the folder alongside the Markdown or export one HTML file.

### Using the figure reader

The [version 1 JSON format](docs/FIGURE_FORMAT.md) remains available for
existing, independent figures. Each one opens on a single-plot board.
For a full Markdown view, `dbslice/markdown` exports `blockSources(text)`,
`readBlock(source)` and `NoteSession`. For a single version 1 figure, use
the original public API.

```js
import { readFigure, mountFigure } from "dbslice/figures";

const definition = readFigure(text);
const view = mountFigure(element, definition);
await view.ready;
// Restore the opening selection or zoom.
view.reset();
// Release the drawing and resize observer when the host closes.
view.destroy();
```

Use `validateFigure(object)` for parsed JSON. The
[schema](integrations/figure-v1.schema.json) is available at
`dbslice/figure-v1.schema.json`. The reader also checks the supplied data
against the requested columns and selections. For direct browser imports,
serve `build/figures.js` beside `build/dbslice.js`. For standalone rendering
without a board, use [the HTML table](#metadata-tables),
[the SVG renderers](#standalone-svg-plots) or
[the WebGL renderers](#standalone-webgl-models).

A `GLTFViewer` block also needs a host-supplied attachment reader. Pass
`mountFigure(element, definition, { readAsset })`, where `readAsset(url, signal)`
returns an `ArrayBuffer` or a promise for one. Wait for `view.ready` to inspect
the mounted canvas or a local error message. Destroying the view aborts the
pending request. Models share a canvas that the host creates on first use.

## Standalone WebGL models

Run `npm run build`, serve the repository with `python3 -m http.server 8000`
and compare the [independent canvas](http://localhost:8000/test/plot-tests/webgl/)
with the [board](http://localhost:8000/test/plot-tests/webgl/board.html).
Both use the same [stator GLB](test/plot-tests/markdown/assets/README.md),
camera direction, lights and vertex colours. The sample model © 2026 Graham Pullan
is distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

To display a [static GLB](docs/FIGURE_FORMAT.md#gltfviewer) in a sized container,
use `dbslice/webgl` or import `build/webgl.js` directly in a browser.

```js
import { createGLBView } from "dbslice/webgl";

const view = await createGLBView(element, await file.arrayBuffer(), {
  cameraDirection: [-1, 0.5, 0.5],
  cameraUp: [0, 0, 1],
});
resetButton.onclick = view.reset;
// When the page or document section closes, call view.destroy().
```

For a host with its own Three.js scene, use the lower-level renderer.
The board's `GLTFViewer` uses this path for both `.gltf` and `.glb` URLs.

```js
import { GLTFRenderer, frameGLTF } from "dbslice/webgl";

const model = new GLTFRenderer({ scene });
model.update({ gltf: await loader.loadAsync(url) });
frameGLTF(camera, controls, model.modelRoot);
renderer.render(scene, camera);
```

The host owns the camera, lights, controls and render pass. Supply each view
with a fresh loader result. The renderer owns its scene objects and GPU resources.
Pass `{ gltf: null }` to clear the model, or call `model.destroy()` to close it.
Call `disposeGLTF(gltf)` for a result superseded before mounting.
SVG-only pages continue to use `dbslice/renderers` independently of Three.js.

### Profiles, meshes and tiles

The other WebGL renderers also draw into a scene supplied by the host.
Import them from `dbslice/webgl` or `build/webgl.js`.

| Renderer | Inputs and updates |
| --- | --- |
| [`LineSeriesGLRenderer`](src/plot/LineSeriesGL.js) | Construct with `{ scene, camera, controls, element }` for an orthographic camera and optional SVG overlay. Pass `{ series, width, height, layout, colourDomain }` to `update()`. Call `updateView()` after moving the camera. |
| [`TriMesh3DRenderer`](src/plot/TriMesh3D.js) | Construct with `{ scene, element }`. Pass TM3 bytes as `update({ data: buffer, layout })`. For an SVG overlay, call `updateView({ camera, width, height })` after framing, resizing or moving the camera. |
| [`ExtractTilesRenderer`](src/plot/ExtractTilesViewer.js) | Construct with `{ scene }`. Call `update({ tileId, gltf })` with a parsed tile or pass `gltf: null` to remove it. On a board the component selects and loads the visible tiles. |

Supply the inner width and height in CSS pixels. Omit `element` for a scene
without axes. Call `destroy()` to remove the renderer's own objects from the scene.

## Plot definitions

Each HTML, SVG and WebGL plot type has one definition in
[`src/plot`](src/plot). The module exports `type`, `surface`, `schema`,
`Renderer` and `Component`. A board creates a `Component`, which uses the
same `Renderer` that an independent page can instantiate directly.
The two bar charts share a renderer.

Import the definitions from `dbslice` or `build/dbslice.js`. If you create
plots directly, use `new LineSeries.Component(options)` and the equivalent
for other types. Saved board descriptions keep their existing type names.

```js
import { MetaDataHistogram, GLTFViewer, validatePlot } from "dbslice";

// Use a filter already registered with the board's context.
const inputs = {
  data: { property: "Yp_hub", filterId: filter.id },
  layout: { xLabel: "Hub loss" },
};
validatePlot(MetaDataHistogram, inputs);
const prepared = MetaDataHistogram.prepareInputs(inputs, context);
const histogram = new MetaDataHistogram.Component(prepared);
const model = new GLTFViewer.Component({ data: { url: "./assets/model.glb" } });
```

For an SVG-only application, `import * as MetaDataHistogram from "dbslice/plot/MetaDataHistogram.js"`
loads the same definition without Three.js. An independent page can validate
`data: { property: "Yp_hub", items: rows }` with an optional `state.range`,
then draw with `new MetaDataHistogram.Renderer({ element, onBrush })`. The host
supplies the current selection and original extent as shown below.

`validatePlot` checks a complete declaration and throws a `TypeError` for
invalid input. It returns the same object on success. For a histogram,
`prepareInputs(inputs, context)` checks the named filter and its dataset
or prepares a private filter for inline rows. `histogram.toSpec()` returns
the current binding and brush range. The session loader handles these steps
when opening a board. The host controls access to URLs. Use `readFigure` or
`validateFigure` for version 1 Markdown blocks and their local attachment rules.

## Metadata buttons

Choose **+**, **Metadata**, **Buttons** and a categorical property. Each
button toggles one value. The buttons and a bar chart on the same property
share their selection when they use the same filter. Brushing a histogram
disables unselected choices with no matching cases.

The compressor example selects one exit pressure at a time.

```json
{
  "type": "MetaDataButtons",
  "data": { "filterId": "cases", "property": "pexit" },
  "layout": { "selection": "single", "allLabel": "All", "valueScale": 0.001 },
  "state": { "selectedKeys": [128000] }
}
```

Include `pexit` in the dataset's `categoricalProperties` to select individual
pressures. It can also remain in `continuousProperties` for use on a numeric
axis. The buttons display kPa and save the original keys in Pa. For a private
control, supply `data.items` in place of `data.filterId`.

- `layout.selection` defaults to `"multiple"`. With `"single"`, choosing a value
  replaces the previous selection.
- `layout.allLabel` adds a button that clears this property alone. Without
  it, press the selected value again to clear a single choice.
- Buttons wrap to fit the available width. Set `layout.numCols` for a fixed
  number of columns. Extra rows scroll within the plot.
- `layout.valueScale` multiplies numeric labels before applying the optional
  D3 `layout.valueFormat`. String labels keep their original text.

For a standalone control, load [dbslice.css](src/style/dbslice.css) and create
`new MetaDataButtons.Renderer({ element, onSelect })` on an HTML element.
Call `update({ categories, selectedKeys, layout })` with a `{ key, value }` pair
per category, where `value` is its count before filtering on this property.
`onSelect` receives the clicked key or `null` for the clear button. The host
supplies the new selection on the next update and calls `destroy()` on removal.

## Metadata tables

On an editable board, choose **+**, **Metadata** and **Metadata table**.
To link a table to a histogram on the same board or another board in the
same Context, give both plots the same `filterId`.

```json
{ "type": "MetaDataTable", "data": { "filterId": "cases" } }
```

The table shows the matching rows in dataset order. Hovering highlights
the same cases in other plots. The headings and case IDs stay visible
while scrolling. The saved plot keeps its filter reference. A self-contained
table can instead supply `data.items` with a unique `itemId` on each row.
Numeric cells display their original values by default. Use a D3 format
such as `layout.valueFormat: ".6~g"` to shorten them. Hover a formatted
cell to see its original value.

For a standalone table, supply a scrollable HTML element and load
[dbslice.css](src/style/dbslice.css). Pass the visible rows to `update()`.
An explicit list of properties keeps the same columns through an empty
selection. D3 matches rows by the type and value of `itemId`.

```js
import { MetaDataTable } from "dbslice";

const table = new MetaDataTable.Renderer({ element, onHighlight });
table.update({ items: rows, properties: ["Yp_hub", "compound_lean"] });
table.highlightItems(["run_190"]);
// When the view closes
table.destroy();
```

## Standalone SVG plots

Five board components share four [renderers](src/svg.js) with independent
pages. Import them from
`dbslice/renderers` in a bundled application or load `build/renderers.js` directly
in a browser. The standalone module includes D3 and works without a board, WebGL
or a data service.

| Board component | Renderer | Data supplied by the host |
| --- | --- | --- |
| `MetaDataHistogram` | `HistogramRenderer` | Rows, property, original extent and brush range |
| `MetaDataScatter` | `ScatterRenderer` | Rows and names of the X, Y and optional colour properties |
| `MetaDataBarChart` | `BarChartRenderer` | Category counts and selected keys |
| `MetaDataRankCorrBarChart` | `BarChartRenderer` | Ordered signed coefficients in `"correlation"` mode |
| `LineSeries` | `LineSeriesRenderer` | Sampled profiles and optional cut positions |

To try both hosts, run `npm run build`, serve the repository root with
`python3 -m http.server 8000` and open the [standalone study](http://localhost:8000/test/plot-tests/standalone/)
or the [linked board](http://localhost:8000/test/plot-tests/standalone/board.html).
Both use [the same 29 cases](test/fixtures/hub-loss-29.json). Select the lower
group, widen the range, move into the gap and clear. The counts should go from
29 to 16, 29, 0 and back to 29. Hover over a profile to find its point, bin
and separation category. Select **hub and casing** to isolate `run_205`.
Select it again to restore the other cases.

The [study](test/plot-tests/standalone/stator.js) joins the [lean angles](test/fixtures/stator-lean.json)
and [exit measurements](test/fixtures/stator-exit.json) by case ID. The latter
come from the Axial Compressor Stator Study metadata and stator exit line
extracts. Each profile retains its own 55 span coordinates.

### A histogram in a page

Save this example at the repository root and open it through the same server.
The page owns the original rows and the current selection. The renderer owns the
axes, bars and brush inside the translated group.

```html
<svg width="480" height="270">
  <g id="loss" transform="translate(53,26)"></g>
</svg>
<script type="module">
  import { HistogramRenderer } from "./build/renderers.js";

  const rows = [
    { itemId: "A", loss: 0.02 },
    { itemId: "B", loss: 0.03 },
    { itemId: "C", loss: 0.05 },
  ];
  const histogram = new HistogramRenderer({
    element: document.querySelector("#loss"),
    onBrush: ({ range }) => draw(range),
  });

  function draw(range) {
    const [low, high] = range;
    const items = rows.filter(({ loss }) =>
      !range.length || (loss != null && loss >= low && loss <= high)
    );
    histogram.update({
      items, property: "loss", fullExtent: [0.02, 0.05], range,
      width: 403, height: 204,
    });
  }
  draw([]);
</script>
```

Pass the inner width and height on each update. Apply margins once in the host.
If you change them, also pass `layout.margin` for axis label placement. Reuse
each instance across resizes. Call `highlightItems(ids)` to link views. Bars
take category keys in place of item IDs. Pass `[]` to clear highlights and
call `destroy()` when the view closes.

- **Histogram.** Supply the original `fullExtent` even for an empty selection.
  The optional `onBrush({ range, brushing })` reports inclusive data coordinates.
  An empty range clears the constraint. While `brushing` is true the range is a
  preview. Restoring a range through `update()` is silent. Omit `onBrush` for
  static SVG. Set `layout.reBin` to fit a nonconstant selection after release.
- **Scatter.** Construct `new ScatterRenderer({ element, onHighlight })` and call
  `update({ items, xProperty, yProperty, width, height, layout })`. Give each
  row a unique `itemId`. Hover reports an array of IDs and retains the difference
  between `7` and `"7"`. Add `cProperty` and a full `colourDomain` to assign
  consistent colours across views. To fix both axes, pass `fullExtents` keyed
  by property and set `layout.noAxesAutoScale`. Filtering and resizing keep a
  zoomed view. Changing axis properties or explicit limits resets it.

### Category counts and correlations

Pass an ordered array of `{ key, value }` pairs to each bar chart. For counts,
the optional `onSelect(key)` reports a click or keyboard activation. The host
toggles the key and supplies the new selection. To match a board, compute
counts with the other filters applied, keeping all categories available.

```js
const counts = new BarChartRenderer({ element: countsGroup, onSelect: toggleCategory });
counts.update({ bars: [{ key: "hub", value: 13 }], selectedKeys: ["hub"], width, height });

const ranks = new BarChartRenderer({ element: rankGroup });
ranks.update({
  mode: "correlation", width, height,
  bars: [{ key: "Inlet angle", value: -0.49 }, { key: "Tip loss", value: 0.74 }],
});
```

Correlation mode draws a fixed −1 to 1 scale with a zero line. The board
computes the coefficients for the current selection and orders them by
increasing magnitude. The four inputs and hub loss have no ties in these 29
cases, so the independent page can use the rank difference formula. Both
omit correlations below two cases.

### Line profiles

```js
const lines = new LineSeriesRenderer({ element: profileGroup, onHighlight: highlightCases });
lines.update({
  width, height,
  series: [{ itemId: "A", label: "Case A", cKey: "baseline", data: samples }],
  colourDomain: ["baseline", "revised"],
  layout: { xLabel: "Exit loss", yLabel: "Span fraction", legendTitle: "Design" },
});
```

Supply each profile's samples as ordered `{ x, y }` pairs. Hover reports item IDs.
Zoom over one axis to adjust just that axis, or over the data to zoom both.
Use `layout.panZoom: false` for a fixed view and `layout.xscale: "time"` for dates.
For aligned profiles, `xAxisMean` or `yAxisMean` groups by `cKey` and shows
the mean and one sample standard deviation on the chosen axis. Samples must
correspond by index. The first profile supplies the other coordinate.

For movable guides, pass `cuts` such as
`[{ dimensionName: "span", type: "y", value: 0.5 }]` on update. The optional
constructor callback `onCut({ dimensionName, value, brushing })` reports a
drag. Call `setCut({ dimensionName, value })` to apply a linked change silently.
Removing or rebinding a guide during a drag restores its original value
and ends the preview with `brushing: false`.

See the [page code](test/plot-tests/standalone/standalone.js) for all five
views sharing a selection, including resize, hover and cleanup.

### Axes, colours and legends

The default margins are 26 px above the data, 24 on the right, 40 below and
53 on the left. Horizontal bar charts use 24 on the left. The board reserves
at least 24 px above and 36 below to fit horizontal titles, including when
reopening an older board. The views share these `layout` settings.

| Setting | Behaviour |
| --- | --- |
| `xLabel`, `yLabel` | Override the axis titles, for example with units. Arrows follow the direction of increasing values. An empty string hides a title. |
| `xTickNumber`, `yTickNumber` | Request a tick count. The horizontal axis reduces the count on narrow plots. Counts use integer positions. Tick settings leave bin edges unchanged. |
| `xTickFormat`, `yTickFormat` | Supply a D3 number format such as `".3f"`. Time axes take a D3 time format. |
| `grid` | Set to `false` to hide the gridlines. |
| `colour`, `fillOpacity` | Single-colour marks default to steel blue (`#4682b4`). Bars use 70% fill opacity and points use 50% with a solid outline. |
| `colourMap` | Supply an ordered array of colours. Legends and marks share a scale. Pass the same `colourDomain` to each renderer to keep colours consistent. |
| `legend`, `legendTitle`, `legendFormat` | Scatter plots with `cProperty` and profiles with `cKey` show a legend by default. Set `legend: false` to hide it. Override the title or supply a D3 number format for numeric categories. |

The legend sits flush right on the Y title row when space permits. On narrower
plots it wraps above the title. If it needs more than 40% of the inner
height, a count indicates the remaining entries. Enlarge the figure before
exporting to show more categories.

### Exporting a PNG

In a browser, `svgToPng` returns a PNG Blob of the current SVG, including its
axes and legend. The default is 2× resolution on a white background.
Use `background: null` for transparency.

```js
import { svgToPng } from "dbslice/renderers";

const png = await svgToPng(document.querySelector("#loss").ownerSVGElement);
```

On a board the axes extend outside the inner SVG. Pass the margins explicitly
with `await svgToPng(plot.plotAreaSel.node(), { margin: plot.layout.margin })`.
The image uses the SVG's own presentation attributes, inline styles and text
colour. Page headers, HTML tooltips and external stylesheets stay outside the
image. For headless output, render into an SVG document and pass the complete
SVG to the host's rasteriser.

## Boards

Load [dbslice.css](src/style/dbslice.css) for board styling. Each top-level
plot or plot group has a light outline and a default 10px inset. Editable
boxes darken on hover to show the area you can move or resize.

### One session for a dashboard or an embedded page

A session describes datasets, filters, dimensions and boards. Each board
contains `plots`. The host chooses a layout mode and a place to mount each
board. Try the [29-case example](test/plot-tests/session-spec/session.js)
by serving the repository root and opening `/test/plot-tests/session-spec/`.
Clear the histogram brush, switch layouts and select **Lower loss**.
The scatter plot and the profiles on the second board follow the histogram.

The [editable dashboard](test/index.html) reads a [single session file](test/session.json).
Select **Baseline** in the bar chart. Both the profiles and the group of GLB viewers
follow the same two cases. Select **Baseline** again to restore all four.

To explore from scratch, give a session board `plots: []` and open it in
dashboard mode. Select **+** or click the board background to open **Add plot**.
Choose a dataset, then **Metadata**, **Profiles** held in memory or a named
result. The chooser lists compatible plots and filters for that dataset.
**Plot declaration** shows the JSON that will be added. Browsing the catalogue
leaves selections intact and reads no result files.

If the dataset has no filter, adding the first linked plot creates one.
A single file needs no filter. Choosing a per-case model adds a group of
viewers that follows the filter. For each model dimension choose **Fixed**
to display one sample, **New control** to name a slider or **Use …** to
share a control already on the Context. The first sample is the default.
New filters and controls appear in **Plot declaration** before you add them.

For example, give two groups separate `timeA` and `timeB` controls and share
`station`. Moving either station slider changes both groups. Select **Pin cases**
in one group and brush a histogram. The pinned group keeps its cases while
the other follows the brush. Both groups still respond to the station slider.
Select the pin again to follow the filter. The same action works on SVG and
WebGL profiles.

In **Add plot**, set **Brush updates** to **Automatic**, **During drag**
or **On release**. Automatic uses the default for the chosen source.
The choice applies to both case selection and slider-driven file reads.

Use `context.toSpec()` to [save the session](#saving-a-session) with the
current control values, pins and filters. The board download saves one board.

```js
import { Context } from "dbslice";

const context = new Context();
const session = {
  datasets: [{
    id: "stator",
    items: [
      { itemId: "A", loss: 0.021, angle: 10 },
      { itemId: "B", loss: 0.037, angle: 15 },
      { itemId: "C", loss: 0.049, angle: 20 },
    ],
  }],
  filters: [{ id: "cases", datasetId: "stator" }],
  boards: [{
    id: "comparison",
    plots: [
      {
        type: "MetaDataHistogram",
        data: { filterId: "cases", property: "loss" },
        layout: { title: "Hub loss" },
        state: { range: [0.02, 0.04] },
      },
      {
        type: "MetaDataScatter",
        data: { filterId: "cases", xProperty: "angle", yProperty: "loss" },
      },
    ],
  }],
};

const [board] = await context.addSessionFromSpec(session, { embedded: true });
board.make(document.getElementById(board.specId));
const saved = JSON.stringify(context.toSpec());
// When the view closes, call context.dispose().
```

Omit `embedded` for an editable dashboard. A plot can specify
`position: { x, y, width, height }` in CSS pixels. The board places plots
without coordinates in a grid below any positioned plots. A board's
`position` can set its width and height. Embedded boards reflow the grid
without changing the saved dashboard coordinates. The authored `board.specId`
survives remounting. The mounted element takes the runtime `board.id`.

Use `readSessionSpec(input)` to check JSON text or an object without reading
files or constructing live datasets and boards. The exported `sessionSchema`
describes the normalised version 1 session. The reader also checks IDs,
references and relationships between fields. A host can supply an array of
`type: "Board"` and `type: "Context"` blocks. Declare shared resources on any
board or in a Context block. The reader collects them before resolving plot references.
Each ID must be unique within its collection.

`context.addSessionFromSpec(input, options)` returns a promise for the boards
in declaration order. Use `await context.addBoardFromSpec(boardSpec, options)`
for a single board. When a view recycles a board, its context keeps the
dataset and live filter, including a selection the reader has cleared.
Opening `state.range` and `state.selectedKeys` apply to untouched constraints.
Two filters on one dataset keep independent selections.

The context registers the new boards and resources before opening selections
notify existing plots. A failed read or a conflicting registration leaves
the existing session in place. If an `itemIdsInFilter` listener throws during
a selection change, dbslice reports the error and continues notifying the
other listeners. An idle board requests no animation frames.

**Data and assets**

- Each row needs a unique `itemId`, either a nonblank string or a safe
  integer. A dataset accepts `items` and optional `series`, or a `url`.
  The reader infers property types from the first row. Supply
  `categoricalProperties` and `continuousProperties` for explicit lists.
  Each category column uses a single value type.
- `LineSeries` and `LineSeriesGL` can use `data: { filterId: "cases" }`
  to select profiles from the dataset's `series` by typed `itemId`.
  Use `data: { datasetId: "stator", itemIds: [7, "A"] }` to pin those cases.
  A plot may provide its own `series`. Metadata plots can supply private
  `data.items` in place of a filter ID.
- For URLs, pass `{ readAsset, signal }` in the options. The host authorises
  each path and returns the content from `readAsset(url, signal)`. A table
  can be JSON text or a decoded array, `{ items, series }` or `{ data, header }`.
  Return an `ArrayBuffer` for a [self-contained GLB](docs/FIGURE_FORMAT.md#gltfviewer)
  or TM3 surface. A tile manifest lists its GLBs in `data.tiles`.
  The loader reads selected tiles on demand.

**One profile file**

For a fixed reference curve, use `data.url` on `LineSeries` or `LineSeriesGL`.
The host supplies JSON points or CSV text through `readAsset` when the plot
first draws. Omit `transform` for a JSON array of `{ x, y }` points.

```json
{
  "type": "LineSeries",
  "data": {
    "url": "./reference.csv",
    "transform": "lineSeriesFromCsv",
    "config": { "xProperty": "span", "yProperty": "loss" }
  }
}
```

The curve stays visible when a filter changes. To link its highlight to a
case, set `data.itemId` and `layout.filterId`. For per-case files, register
the template on the dataset and refer to it by `sourceId`.

**Named profile sources**

To read profiles only for selected cases, add a source to the dataset's
`sources` array. Each ID belongs to that dataset.

```json
{
  "id": "exitLoss",
  "type": "lineSeries",
  "urlTemplate": "./items/${itemId}/profile.json",
  "transform": "lineSeriesFromLines"
}
```

Both `LineSeries` and `LineSeriesGL` accept the same bindings.

```json
{ "type": "LineSeries", "data": { "filterId": "cases", "sourceId": "exitLoss" } }
```

The filter identifies the dataset. To pin a comparison, use
`data: { datasetId: "stator", sourceId: "exitLoss", itemIds: [7, "A"] }`.
An empty list shows no profiles. Set `data.maxItems` to limit reads to the
first cases in selection order. `layout.filterId` can link highlights separately.

For a pinned line plot or viewer group, `data.followFilterId` names the filter
to resume when you unpin. Saving a session adds this field when selection and
highlighting use different filters. Unpinning uses the filter's current cases.

For file sources, the host receives one URL per requested case with
`${itemId}` encoded as a path component. The host can read from disk,
an in-memory cache or HTTP through `readAsset(url, signal)`.
The default `lineSeriesFromLines` transform accepts an array of `{ x, y }`
points or its JSON representation. For CSV text use `lineSeriesFromCsv`
with optional `config.xProperty` and `config.yProperty` for the column names.
Both transforms accept `config.cProperty` for a metadata colour key.

**Time snapshots**

Use `lineSeriesFromTimeSnapshotCsv` when a single CSV contains several
profiles of one case. It works with a single `data.url` or a dataset source.

```json
{
  "id": "spanwiseLoss",
  "type": "lineSeries",
  "urlTemplate": "./items/${itemId}/snapshots.csv",
  "transform": "lineSeriesFromTimeSnapshotCsv",
  "config": { "yProperty": "span", "cProperty": "Simulation type" }
}
```

```csv
span,10,2
0.0,0.034,0.029
0.5,0.026,0.021
1.0,0.031,0.027
```

Here `span` gives the shared Y coordinates. Each other column supplies X
values at one timestep. The plot draws steps 2 and 10 in numeric order.
An omitted `yProperty` uses the first non-numeric header. Each timestep
must be distinct and samples must be finite. An empty case file is an error.

`maxItems` limits cases before expanding timesteps. All curves of a case
share its ID, highlight and metadata colour. When showing mean bands,
each profile has equal weight, so a case with more steps contributes more.

**In-memory and derived profiles**

The same binding works for profiles held in memory or calculated by
another plot. Each of these is an alternative entry in `dataset.sources`.

```json
[
  {
    "id": "exitLoss", "type": "lineSeries",
    "data": { "series": [{ "itemId": 7, "data": [{ "x": 0, "y": 1 }, { "x": 1, "y": 4 }] }] }
  },
  {
    "id": "cutLoss", "type": "lineSeries", "derivedDataName": "exitCut",
    "config": { "joinSegments": true }
  }
]
```

The second entry reads the current rows of the Context's `exitCut` store.
Use `joinSegments` for mesh cuts. Omit it for rows of `{ x, y }` points.

In-memory and derived profiles update as you drag a brush. Per-case file
reads start on mount and after release. You can [change this behaviour](#brush-updates)
for a source or a single view.

The session saves the binding and source declaration, including any inline
samples. To reopen a session, supply `readAsset` for external files and
recreate live calculations for derived profiles.

**Plot groups**

The following plot keeps an explicit chart and adds a viewer for each
selected case. The group can also pin cases with `data.itemIds` instead
of following a filter. A group with fixed child positions uses `plots`
alone. Automatic groups can combine `plots` and a `ctrl` template for
`GLTFViewer` or `TriMesh3D`.

```json
{
  "type": "PlotGroup",
  "data": { "filterId": "cases" },
  "plots": [
    { "type": "MetaDataHistogram", "data": { "filterId": "cases", "property": "loss" } }
  ],
  "ctrl": {
    "type": "GLTFViewer",
    "position": { "width": 240, "height": 220 },
    "data": { "url": "./items/${itemId}/model.glb" },
    "layout": { "title": "Case ${itemId}" }
  }
}
```

**Viewer sources and dimensions**

To compare two times at the same station, add a source to the dataset's
`sources` catalogue. Use `triMesh` for TM3 and `gltf` for GLB.

```json
{
  "id": "mach",
  "type": "triMesh",
  "urlTemplate": "./items/${itemId}/mach_${time}_${station}.tm3",
  "dimensions": {
    "time": { "min": 0, "max": 500, "step": 1 },
    "station": { "min": 0, "max": 20, "step": 1 }
  }
}
```

Declare `timeA`, `timeB` and `station` in the session's `dimensions` array,
each with a `name` and an initial `value`. The following group uses `timeA`.
Make a second group with `"time": "timeB"` and keep the station binding.

```json
{
  "type": "PlotGroup",
  "data": { "filterId": "cases" },
  "ctrl": {
    "type": "TriMesh3D",
    "data": {
      "sourceId": "mach",
      "dimensions": { "time": "timeA", "station": "station" }
    }
  }
}
```

- A string names a live Context dimension. A number fixes the value, so
  `"time": 100` keeps a reference view at one time. Bind every dimension
  in the source. Omit `dimensions` for a file that varies only by case.
- A group supplies the case and dataset to each viewer. Pin a group with
  `data: { datasetId: "stator", itemIds: [7, "A"] }`. For an individual
  viewer, add `datasetId` and a single `itemId` alongside `sourceId`.
- The file value is the closest available sample to
  `(value + offset) * multiplier`. The defaults are 0 and 1. Samples start
  at `min` and advance by `step` up to `max`. Ties select the higher sample
  and out-of-range values select the nearest endpoint.
- A viewer reads through the host on mount and when its file changes.
  Changing the sample preserves a chosen camera view.

### Brush updates

The filter and sliders publish intermediate values throughout a drag.
Each receiving plot decides when to use them. Metadata and in-memory
profiles follow the drag by default. Per-case files normally wait for release.

Set `updateDuringBrushing` on a dataset source to change its default.
Set `layout.updateDuringBrushing` on a plot or group to override it for
that view. Use `true` for live previews, `false` to wait for release and
omit the field to inherit the default. Both settings survive saving and reopening.

For example, this plot previews a file-backed result while another plot
using the same source can wait for release.

```json
{
  "type": "LineSeries",
  "data": { "filterId": "cases", "sourceId": "exitLoss" },
  "layout": { "updateDuringBrushing": true }
}
```

On a `PlotGroup` the setting controls when viewers enter and leave the group.
Generated viewers also inherit it for slider changes. Use
`ctrl.layout.updateDuringBrushing` if the viewers need a different setting.
Pinning fixes the case IDs. The sliders still work on pinned cases.

### Saving a session

`context.toSpec()` saves all session boards, resources, current dimensions
and filter selections. A constraint normally appears on its histogram or
bar chart. If the last such control was removed, the filter keeps it in
`state`, for example `[{ "property": "loss", "range": [0.02, 0.04] }]`.
The session saves a group template once. It keeps inline data and external
URLs, so referenced files must accompany the JSON. Transient highlights,
camera movements and zoom stay local to the view.

You can save while a read is pending. Reopening uses the saved selection
and dimension values to request the files again from the new host.

`board.toSpec()` and a session board's download button save one board.
Its destination context supplies the named resources. Use the trusted
JavaScript API below for custom components, callbacks and `fetchData`.
The Markdown viewer and Obsidian use [the same declarations in fences](#linking-plots-across-a-note).

### Embedding boards in a document

Use one `Context` for a report. Mount a board in each element between
paragraphs. Give plots the same filter ID when their selections should follow
each other. A second filter on the same dataset gives an independent selection.

```js
import { Box, Context, Dataset, MetaDataHistogram } from "dbslice";

const context = new Context();
const dataset = new Dataset({ data: rows }); // Each row has itemId and loss.
dataset.applyOptions();
context.addDataset(dataset, "stator");
const filter = context.getOrCreateFilter("cases", "stator");

const histogram = new MetaDataHistogram.Component({
  data: { property: "loss", filterId: filter.id },
});
const board = context.addBoard({
  embedded: true,
  boxes: [new Box({ component: histogram })],
});
board.make(document.querySelector(".distribution"));
```

The board takes its container's width. Its top-level boxes share a grid with
defaults of `layout: { columns: 2, gap: 16, height: 320, minColumnWidth: 320 }`.
Sizes are in CSS pixels and `columns` is a maximum. A single box fills the
board. Narrower containers stack plots in place, preserving selection.
The page scrolls normally. Hold Shift while scrolling to zoom a plot.
Embedded boards fix their boxes and omit the toolbar and background menu.
A dashboard with only `fixed: true` keeps its toolbar and box controls.

In either mode, set `layout.icons` on a plot to offer actions to the reader.
The default is `[]`. Use `"remove"` to remove that plot, `"filter"` to choose
cases or follow a named filter, and `"add"` on a plot group to add a filter
plot. For example, `layout: { title: "Cases", icons: ["add", "filter"] }`
gives the group two actions while its children keep their own settings.

`addBoard(options)` returns a new board. Passing an existing `Board` to
`addBoard(board)` registers it and returns its ID. Use `addBoardFromJson()`
for saved box descriptions. The [three-board HTML report](test/plot-tests/fixed-board-documents/report.js)
uses this form. Pass the host element to `make(element)` or set `targetId` and
call `make()`. The mounted element takes the board ID until removal.

Use `getDataset(id)` and `getFilter(id)` to look up named resources. To
register a filter yourself, call `addFilter(filter, id)`. The context assigns
IDs when omitted and rejects duplicate names. `getOrCreateFilter(id, datasetId)`
reuses a named filter and rejects a conflicting dataset.

Remove a section with `board.remove()`. Its context retains the selection
even if no boards remain. Call `context.dispose()` when the report closes.

### Sharing a window between independent views

An ordinary context owns its WebGL manager. The first WebGL plot creates the
renderer and canvas. SVG boards need neither. An application with several
independent views can share one manager per window and give each context
a unique ID prefix.

```js
import { Context, WebGLManager } from "dbslice";

const webgl = new WebGLManager({ window });
const left = new Context({ idPrefix: "left", webgl });
const right = new Context({ idPrefix: "right", webgl });
// Mount boards in the two panes. Their IDs start at left-board-0 and right-board-0.
left.dispose();    // The right pane can still draw.
right.dispose();
webgl.dispose();   // The application owns this shared manager.
```

Mount each board in the manager's window. For a pop-out, create a separate
manager with that window. The manager redraws visible plots on scroll and
window resize. An embedded board with WebGL plots also requests a redraw
when an ancestor changes size, for example when an image loads above the
board. Call `webgl.requestRender()` if the host moves a pane without a scroll
or size change.

On both dashboard and embedded boards, `GLTFViewer` refits the model when
the plot's aspect ratio changes. Once you adjust the camera or receive a
synchronised view, resizing preserves that view. Call `viewer.resetView()`
to restore the opening view and resume automatic fitting.

### Saving and reopening a trusted box description

For a board made with `addBoard()` or `addBoardFromJson()`, use the download
button to save `board.json` or call `board.toJson()` for the same
description in memory. A board refers to its host element, datasets and filters by ID.
Register the corresponding datasets and filters in the destination context first.

```js
const saved = board.toJson();
context.removeBoard(board);
const reopened = context.addBoardFromJson(saved);
reopened.make();
```

To open the file elsewhere, parse it as JSON and set `saved.position.targetId` to
the new host element's ID before calling `addBoardFromJson`.

- Static boxes retain their layout, plot settings, item IDs and inline data.
  An inline `ArrayBuffer` uses Base64 in a `$dbsliceArrayBuffer` object.
- A group saves its `ctrl` template once. Its generated viewers follow the selection
  on load. Hand-placed children stay in the group's `boxes` array.
- Choosing an explicit list saves the ordered IDs, including an empty list. Choosing
  a filter saves the binding, so the destination filter supplies the items. Derived
  plots keep the store name. The context owns filter criteria, live dimensions and
  derived rows. The board carries the corresponding settings and defaults.
- Fetched results, pending requests, event listeners and WebGL resources stay out
  of the file. Use JSON settings and registered transforms such as `dataFilterType`.
  Export raises an error for a JavaScript callback that JSON cannot represent.

Older boards using `dataFilterType: "threeMeshFromStruct"` now report an error.
That filter produced geometry for the retired `threeSurf3d` plot. To display
those surfaces in `TriMesh3D`, convert the source data to [TM3](#tm3-values-and-geometry).

### Plot lifecycle

All plot families inherit `make()` and `update()` from `Plot`. Mounting creates the
plot area and runs `initBindings()` synchronously. The first update runs once after
the box finishes layout. A standalone caller can use `await plot.make()` to wait
for it.

Each update resolves any requested data, sizes the plot area and awaits
`updateContent()`. A concrete plot implements that
hook for its normal, resized and empty states. Existing custom plots should rename
`doUpdate()` or `updateSceneFromData()` to `updateContent()`.

For a new plot, follow [MetaDataHistogram](src/plot/MetaDataHistogram.js) or
[GLTFViewer](src/plot/GLTFViewer.js). Export a stable `type`, set
`static componentType = type` on `Component` and add the definition module to
[`plotDefinitions`](src/plot/getComponentFromType.js). Saving and reopening
use that name. Adding a plot should require no edits to `src/core/composition`.

The session reader checks each definition's schema. Use `prepareInputs` for
field relationships and data bindings. Use `loadData` for host-authorised
reads. A control that contributes to a shared filter declares
`filterSelection`. Other interaction state stays local to the component.
The component's `toSpec()` reports its current declaration. Board saves
positions and decides how to lay out the plots on reopening.

Use `requestUpdate()` to coalesce changes into one animation frame. Use
`requestDataUpdate()` when the next update needs fresh data. Call
`super.initBindings()` and `super.remove()` whenever overriding those hooks.

### Shared plot inputs

`Plot.initBindings()` follows dimension URLs and derived stores declared in
`fetchData`. Use the same helpers for plot-specific inputs. Each binding reads the
current source and replaces its previous listeners. Removing a plot releases them all.

| Helper | Behaviour |
| --- | --- |
| `bindFilterFromData()` | Call in `initBindings()` to follow `data.filterId`. The plot keeps a manual selection until the input ID changes. |
| `bindFilter({ filterId })` | Returns the filter and schedules updates when membership changes. Also binds its highlights by default. |
| `bindHighlight({ filterId })` | Returns the highlighted IDs. Calls `highlightItems(ids)` when enabled. A plot can follow a separate filter for highlights. |
| `bindDimensions({ names, role, initialValues, onChange })` | Returns a map of current values. The optional defaults map fills missing values. The callback receives the name and dimension state. A role such as `"cuts"` keeps these subscriptions separate from the URL. |
| `bindDerivedData({ name })` | Returns the current store data and requests fresh data when the store changes. |

For profiles already in memory, pass the full array to either `LineSeries` or
`LineSeriesGL`. Use the histogram's filter to make the curves follow its brush.

```js
import { LineSeries } from "dbslice";

const profiles = new LineSeries.Component({
  data: { series, filterId: filter.id },
  layout: { xLabel: "Exit loss", yLabel: "Span fraction" },
});
```

Each profile keeps its original samples and colour as cases enter and leave
the selection. The numeric ID `7` and the string `"7"` identify different cases.
Use `layout.filterId` alone for linked highlighting with all profiles visible.
If both IDs are supplied, `data.filterId` controls membership and
`layout.filterId` controls highlighting. Fetched profiles update when
brushing ends.

To change the live selection of a fetched line plot or viewer group, set
`plot.boxEvents.data.fetchByFilter.state = { filterId }`. The selection keeps the
dataset, labels and colour values together as membership changes.

### WebGL and board removal

Update the scene in `updateContent()`. `WebGLPlotBase` schedules a redraw on success
and draws in `renderScene()` during the board's render pass. Call `requestRender()`
for late tile arrivals. If a render observer or scheduled job fails, the board
reports the error in the console and continues with the remaining callbacks.

The default camera is perspective. A planar plot can return
`super.getCameraSpec("ortho")` from `getCameraSpec()`. Use `configureControls(controls)`
to customise OrbitControls and `onControlsChange()` to update axes or select tiles.

In `LineSeriesGL`, use the wheel over the plot to zoom both axes and right-drag to pan.
Over a single axis, use the wheel to zoom or drag to pan just that axis. Resizing keeps
the visible data ranges. Changing the configured or automatically computed ranges
fits the camera to the new bounds.

Controls receive input on the local plot area. Camera damping is off, so
rotation and panning stop when the drag ends. With `layout.cameraSync` enabled on
both viewers in a group, a gesture updates the peer on the next render pass.
Call `board.remove()` or `context.removeBoard(boardOrId)` to stop that board's
scheduler, release its plots and restore the mount element. Create a new board to
reuse the element. Other boards keep their shared renderer.

### Mesh cuts and profiles

On a constant-X surface, `TriMesh3D` displays Y across the plot and Z upwards.
Drag a cut to preview its position. The linked profile updates on release. Set
`cutWhileBrushing: true` on an individual cut or on the layout for live updates.
Other views can move the same cut through its shared dimension.

For example, put the following entry in `layout.cuts` to sample the centre of
the [test plane](test/data/item_00/f_plane_xmid.tm3).

```json
{ "type": "x", "dimensionName": "meshY", "value": 0.5, "dataStoreName": "profile" }
```

| Cut type | Coordinate held constant | Profile coordinate |
| --- | --- | --- |
| `x` | Y | Z |
| `y` | Z | Y |
| `r` | Radius in the YZ plane | `atan2(Y, Z)` in radians |
| `theta` | `atan2(Z, Y)` in radians | Radius in the YZ plane |

The mesh interpolates vertex coordinates and field values along triangle edges.
The derived store holds pairs of `[profile coordinate, value]` samples per segment
and one row per item. Give each standalone mesh its own `itemId` when sharing a store.
Use `fetchData.derivedDataName: "profile"` and `dataFilterType: "lineSeriesFromDerivedData"`
on the receiving plot. Use `layout.segmentedLine: true` in `LineSeries` to keep gaps.
For a single continuous profile, `dataFilterConfig.joinSegments: true` sorts and
joins the samples for `LineSeriesGL`.

### TM3 values and geometry

`TriMesh3D` uses **the samples as stored** for both colouring and cut profiles.
`layout.vScale` sets the colour limits in those units and defaults to `[0, 1]`.
Changing it leaves the profile values unchanged. A TM3 file records a range for
each field but has no flag identifying how the samples were encoded.

| Source | Stored samples | Field range |
| --- | --- | --- |
| [Test data generator](test/data/gendata.py) | Original field values | Original minimum and maximum |
| [VTK converter](python_utils/vtk_to_tm3.py) | Normalised per surface and timestep | Original minimum and maximum |
| VTK converter with `store_value_range: false` | Same normalised samples | `[0, 1]` |

For a known normalised field with original limits retained, the physical value is
`min + sample * (max - min)`. The converter writes zero for a constant field and
retains `[c, c]` by default. Suppressing the original limits loses the information
needed to recover physical units. Values between zero and one alone cannot identify
the encoding. When comparing surfaces or timesteps, check their individual ranges.

Each timestep contains every surface in the same order. Step zero supplies the
geometry for each surface. Later steps can omit geometry by recording zero triangles
and keeping the vertex count. The converter does this only when all constituent
files specify `fixed_vertices` and the vertices and indices match step zero exactly.
Each step still provides its own field samples. The viewer displays the first field
of the first step. Import `readTM3` from `dbslice/webgl` and use
`readTM3(buffer).getSurface(step, surface)` to read other steps by zero-based index.

### Plot data and selection

A `Filter` selects dataset items. A transform converts a payload into the data a plot
uses. Board JSON still calls the transform and its settings `dataFilterType` and
`dataFilterConfig`. Registered transforms receive `(payload, { itemsOnPlot, config })`.
For an item template, the IDs, labels and colour values share the request's ordering
and item limit. Single URLs and derived stores pass `null` for `itemsOnPlot`.

The plot keeps the live selection and the last successful dimension URL outside its
saved fetch settings. An explicit list stops following filter membership. Selecting
a filter resumes it. A failed request retains the previous result, displays the error
and retries on the next update.

### Working with board-box

This development branch uses board-box 0.2.55-rc.1 for mounting in a
pop-out window. The lockfile resolves it to `vendor/board-box-0.2.55-rc.1.tgz`.
Run `npm ci` to install
the pinned copy, then `npm test` to rebuild and check the browser module before
`npm pack`. The dbslice package bundles the installed board-box dependency
alongside the ES module, source, styles and TM3 converter. It can be installed
without either repository.

To test a different board-box revision locally, run `npm ci`, `npm test`, `npm run build`
and `npm pack` in its checkout. From dbslice, run
`npm install --no-save /path/to/board-box-<version>.tgz` with the generated file,
then `npm test`. Run `npm ci` to return to the pinned package.

To update the pin, copy the tested archive to `vendor/` and set `version` below
to the new board-box version. Keep the archive path in the
lockfile and the exact version in `package.json` so consumers can verify the
bundled dependency with `npm ls board-box`.

```sh
version=0.2.55-rc.1
npm install --save-exact "./vendor/board-box-$version.tgz"
npm pkg set "dependencies.board-box=$version"
npm install --package-lock-only
```

Remove the superseded archive and verify a clean install with `npm ci` and `npm test`.


