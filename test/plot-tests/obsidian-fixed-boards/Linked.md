# Exit loss and stator lean

Each curve shows the exit loss along the span of one stator. Hover over a
curve to highlight its case in the scatter plot below.

```dbslice
{
  "type": "Board",
  "id": "profiles",
  "plots": [
    {
      "type": "LineSeries",
      "data": { "filterId": "cases" },
      "layout": {
        "xLabel": "Exit loss (Yp)",
        "yLabel": "Span fraction",
        "xRange": [-0.1, 0.6],
        "yRange": [0, 1],
        "legendTitle": "Lean (°)",
        "legendFormat": ".3f",
        "colourMap": ["#236b9f", "#bf5727"]
      }
    }
  ]
}
```

## Which designs have lower hub loss?

The saved range selects 16 of the 29 designs. Choose **All cases** to see
both lean angles, then drag the histogram brush to compare the exit profiles.

```dbslice
{
  "type": "Board",
  "id": "comparison",
  "plots": [
    {
      "type": "MetaDataHistogram",
      "data": { "filterId": "cases", "property": "Yp_hub" },
      "layout": { "xLabel": "Hub loss (Yp_hub)", "yLabel": "Cases", "xTickNumber": 7 },
      "state": { "range": [0.02, 0.04] }
    },
    {
      "type": "MetaDataScatter",
      "data": {
        "filterId": "cases",
        "xProperty": "compound_lean",
        "yProperty": "Yp_hub",
        "cProperty": "compound_lean"
      },
      "layout": {
        "xLabel": "Compound lean (°)",
        "yLabel": "Hub loss (Yp_hub)",
        "noAxesAutoScale": true,
        "legendTitle": "Lean (°)",
        "legendFormat": ".3f",
        "colourMap": ["#236b9f", "#bf5727"]
      }
    }
  ]
}
```

## Where were the profiles measured?

The coloured plane marks the sampling location for `run_190`.

```dbslice
{
  "type": "Board",
  "id": "geometry",
  "plots": [
    {
      "type": "GLTFViewer",
      "data": { "url": "./assets/run_190.glb" },
      "layout": { "cameraDirection": [-1, 0.5, 0.5], "cameraUp": [0, 0, 1] }
    }
  ]
}
```

Model © 2026 Graham Pullan, from the [dbsliceAI sample data v1.1.0](https://github.com/dbslice/dbslice-ai-sample-data/releases/tag/v1.1.0), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

```dbslice
{
  "type": "Context",
  "datasets": [{ "id": "stator", "url": "./assets/stator.json" }],
  "filters": [{ "id": "cases", "datasetId": "stator" }]
}
```
