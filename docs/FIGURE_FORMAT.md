# dbslice figure JSON · version 1

A `dbslice` fence in Markdown holds one JSON object. A compatible reader draws an
interactive figure. A plain Markdown viewer shows the JSON. The same object can
also travel as a JSON file without the fence.

This guide covers the original independent figures. For new notes with shared
datasets or selections, use [Board and Context fences](../README.md#linking-plots-across-a-note).
Both formats open on embedded boards. Hold Shift while scrolling to zoom.

## A complete example

Copy this block into a note. The histogram opens with two cases selected.
Clearing the brush reveals the third. The [stator note](../test/plot-tests/markdown/stator.md)
contains all five SVG plot types and one interactive GLB model.

````markdown
```dbslice
{
  "version": 1,
  "id": "hub-loss",
  "type": "MetaDataHistogram",
  "data": {
    "property": "Yp_hub",
    "items": [
      { "itemId": "run_190", "Yp_hub": 0.03954002 },
      { "itemId": "run_205", "Yp_hub": 0.02127637 },
      { "itemId": "run_525", "Yp_hub": 0.05448031 }
    ]
  },
  "layout": { "xLabel": "Hub loss", "xTickNumber": 7 },
  "state": { "range": [0.020, 0.040] }
}
```
````

## Common fields

| Field | Meaning |
| --- | --- |
| `version` | Required. The number `1` identifies the figure format independently of the dbslice release. |
| `id` | Required. A nonblank string unique within the document. |
| `type` | Required. One of the six case-sensitive plot names below, matching the board class’s `componentType`. |
| `data` | Required. Measurements and property names for an SVG plot, or a local model path for a GLB. |
| `layout` | Optional. Presentation settings for this type. The host supplies the available size. |
| `state` | Optional. The author's opening selection. Omit it or use `{}` for the default view. |

Each figure works independently. Exploring or resizing it leaves the original
JSON intact. Reopening restores the saved state. A [dbslice board](../README.md#boards)
also groups plot inputs under `data` and presentation under `layout`. Embedded
figures accept no board bindings, network requests or callbacks in the JSON.

All arrays of cases are nonempty and retain their order. Each case has a unique
`itemId` within the figure, either a nonblank string or an integer from
−9007199254740991 through 9007199254740991. The number `7` and the string `"7"`
are distinct. A property name is the exact key of a field in each row. It can
contain spaces and must be nonblank. Reserve `itemId` for case identity. Include
only the fields specified for the chosen type.

Measurements are finite JSON numbers. Zero and repeated measurements are valid.
A category key can be a string or finite number. Category comparisons preserve
the same distinction between strings and numbers as case IDs.

## Figure types

### MetaDataHistogram

Set `data.property` to the measured property. Each row in `data.items` contains
`itemId` and that measurement. Set `state.range` to `[]` for all cases or
`[low, high]` in measurement units with finite endpoints and `low <= high`.

Both endpoints are inclusive. Equal endpoints select exact matches. A range
with no matches remains active. The visible brush is clipped to the axis.
Every change filters the original rows so widening can bring cases back.

The [histogram renderer](../src/plot/MetaDataHistogram.js) fixes the bin
edges from the full population. It pads the extent by 5% at each end and uses
the scale’s `ticks(20)` as suggested thresholds. A constant column uses the
absolute value as its span, with a fallback of 1 at zero. Each bin includes
its lower edge. The last bin also includes its upper edge.

### MetaDataScatter

Set `data.xProperty` and `data.yProperty` to the measured properties. Each row
in `data.items` contains `itemId` and the two measurements. An optional
`data.cProperty` names a category field in each row. It can reuse an axis
property. Rows can also include a text `label` for the point. The case ID
provides the fallback label. This view has no saved state fields.

### MetaDataBarChart

Set `data.property` to a category property. Each row in `data.items` contains
`itemId` and the category key under that property. The host counts cases by
key. To open with categories selected, set `state.selectedKeys` to an array of
distinct keys present in the rows. An empty array clears the constraint.
The bars retain their counts so readers can select another category.

### MetaDataRankCorrBarChart

Set `data.inputProperties` to a nonempty array of distinct property names and
`data.outputProperty` to a different property name. Supply at least two rows
in `data.items`, each with `itemId` and all the named measurements.
Every column used in the calculation must vary.

Following the board convention, sort cases by descending output before using
`sampleRankCorrelation` from simple-statistics for each input. Equal values
receive successive ranks in row order. This makes the order of tied observations
significant. Display signed coefficients in order of increasing absolute value.
Preserve input order for equal magnitudes. This view has no saved state fields.

### LineSeries

Use `data.series` for the profiles. Each profile carries an `itemId`, an optional
text `label`, an optional category key `cKey` and a nonempty `data` array of
`{ "x": 0.2, "y": 0.8 }` samples. Both coordinates must be finite numbers.
Each profile supplies its own coordinates in drawing order. Profiles can have
different numbers of samples. This view has no saved state fields.

### GLTFViewer

```dbslice
{
  "version": 1,
  "id": "stator-geometry",
  "type": "GLTFViewer",
  "data": { "url": "./assets/run_190.glb", "itemId": "run_190" },
  "layout": {
    "title": "Stator blades and exit plane",
    "cameraDirection": [-1, 0.5, 0.5],
    "cameraUp": [0, 0, 1]
  }
}
```

Use a path of the form `./assets/name.glb` relative to the Markdown note.
The filename starts with an ASCII letter or digit. It may also contain spaces,
underscores, hyphens and dots. Nested paths, absolute paths and remote URLs
are invalid. `data.itemId` optionally identifies the case. The host reads
the attachment. A browser editor asks the reader to choose the file.

The optional `layout` fields are a text `title`, `cameraDirection` from the
model centre towards the camera and `cameraUp` for the vertical direction.
The vectors default to `[0, 0, 1]` and `[0, 1, 0]`. Give each three finite
components and keep them nonzero and nonparallel. The host fits the opening
view to the model. **Reset view** restores it. There are no saved state fields.

The [attachment reader](../src/filters/validateGLB.js) accepts a single static
glTF 2.0 triangle scene with an embedded binary buffer, floating-point positions
and optional normals and vertex colours. The model can use simple materials.
The current limits are 8 MiB per file, 500,000 vertices and one million triangles.
Textures, animations, extensions, custom attributes and external dependencies
are outside this subset. Document attachments, session assets and
`createGLBView` use the same GLB checks.

## SVG layout

All settings are optional. Use the field names in this table exactly.

| Available on | Settings |
| --- | --- |
| All types | `title` and `xLabel` are plain text. `grid` is a boolean. `colour` takes a six-digit hex colour such as `"#16766e"` for single-colour marks. `xTickNumber` is a tick count hint from 1 to 50. |
| Histogram, scatter and lines | `yLabel` is plain text. `yTickNumber` is a tick count hint from 1 to 50. |
| Scatter and lines | `xRange` and `yRange` are pairs of distinct finite endpoints. Reverse the endpoints to reverse the axis. |
| Scatter and lines | `colourMap` is a nonempty array of six-digit hex colours. `legend` is a boolean. `legendTitle` is plain text. For numeric keys, `legendFormat` accepts `.0f` through `.9f` for fixed decimal places. |
| Lines | `lineWidth` is a positive finite number in CSS pixels. |

Tick counts must be integers. The host may reduce them to fit the available
space. Changing a tick count leaves histogram binning unchanged.

## Portability and validation

All embedded rows travel with the file, including cases outside the saved
selection. Include only data the recipient may see. Keep units, selection
criteria, exclusions, source study, version when known and any evidence
link in the surrounding Markdown. To share a note with a GLB, send its assets
directory alongside the Markdown. The HTML export includes the reader and a
copy of each referenced model. It works offline, including after the original
files move. Export reports unavailable or invalid attachments before writing.

Preserve original precision when exporting. Round labels for display. The
stator example uses values rounded to eight decimal places. At the lower
bound `0.03307509`, the embedded value of `run_194` falls inside the selection.
The source value `0.033075085970883364` falls outside.

1. The [JSON Schema](../integrations/figure-v1.schema.json) describes the structure
   of one block using Draft 2020-12. Unknown fields and types are errors.
2. The [reader](../integrations/figure-v1.js) accepts a fence body through
   `readFigure(text)` or an already parsed object through `validateFigure(figure)`.
   It checks column names against rows, typed IDs, finite numbers, variation,
   range order and selection membership. Both functions return a validated
   figure without inserting defaults. The parser uses `JSON.parse`, which
   retains only the last value of a repeated member name. Use unique keys.
3. The host checks IDs across the document, displays labels as text and keeps
   the source of a failed block available alongside the error. Other figures
   remain usable.
