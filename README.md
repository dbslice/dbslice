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
architecture, builds the ES module, runs unit tests and opens all three board pages
in isolated browser contexts. Browser requests use repository files and require no
running server.

With Python 3 and NumPy available, `npm test` also converts temporary VTK files and
reads the result through `TriMesh3D`. Set `PYTHON` to select a Python executable.
The converter test reports a skip if the interpreter or NumPy is missing.

Run `npm run test:browser` to exercise an existing build. To inspect the mixed board
manually, serve the repository root over HTTP and open `/test/plot-tests/smoke-mixed/`.

### Saving and reopening a board

Use the download button to save `board.json` or call `board.toJson()` for the same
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

### Plot lifecycle

All plot families inherit `make()` and `update()` from `Plot`. Mounting creates the
plot area and runs `initBindings()` synchronously. The first update runs once after
the box finishes layout. A standalone caller can use `await plot.make()` to wait
for it.

Each update resolves any requested data, sizes the plot area and awaits
`updateContent()`. A concrete plot implements that
hook for its normal, resized and empty states. Existing custom plots should rename
`doUpdate()` or `updateSceneFromData()` to `updateContent()`.

For a new plot, declare a stable name such as `static componentType = "ProfilePlot"`
on the class and add the class to `getPlotClasses()` in
[`getComponentFromType.js`](src/plot/getComponentFromType.js). Saving and
reopening use that name. A plot without a type raises an error on export.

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

To change the live selection of a line plot or viewer group, set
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

Controls receive input on the local plot area. With `layout.cameraSync` enabled on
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
of the first step. `getSurface(step, surface)` reads the other steps by zero-based index.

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

dbslice 3.1.0 requires board-box 0.2.54. In this checkout, `package-lock.json`
resolves that version to `vendor/board-box-0.2.54.tgz`. Run `npm ci` to install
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
version=0.2.54
npm install --save-exact "./vendor/board-box-$version.tgz"
npm pkg set "dependencies.board-box=$version"
npm install --package-lock-only
```

Remove the superseded archive and verify a clean install with `npm ci` and `npm test`.


