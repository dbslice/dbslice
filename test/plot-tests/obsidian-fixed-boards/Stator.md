# Hub loss and stator lean

These 29 compressor stators all have 100 blades, yet their hub loss coefficients fall into two distinct groups. How closely does the split follow blade lean?

```dbslice
{
  "version": 1,
  "type": "Board",
  "id": "comparison",
  "data": { "url": "./assets/stator.json", "filterId": "cases" },
  "plots": [
    {
      "type": "MetaDataHistogram",
      "data": { "property": "Yp_hub" },
      "layout": {
        "title": "Distribution of hub loss",
        "xLabel": "Hub loss (Yp_hub)",
        "yLabel": "Cases"
      },
      "state": { "range": [0.02, 0.04] }
    },
    {
      "type": "MetaDataScatter",
      "data": {
        "xProperty": "compound_lean",
        "yProperty": "Yp_hub",
        "cProperty": "compound_lean"
      },
      "layout": {
        "title": "Hub loss by lean angle",
        "xLabel": "Compound lean (°)",
        "yLabel": "Hub loss (Yp_hub)",
        "legendTitle": "Lean (°)",
        "legendFormat": ".3f",
        "colourMap": ["#236b9f", "#bf5727"]
      }
    }
  ]
}
```

Choose **Saved range** to isolate the 16 lower-loss designs. All have 16.72° of lean. The other 13 have almost none. Drag the selection across the histogram to see how the scatter plot and exit profiles change together.

## Where does the loss change?

With **All cases** selected, the two groups overlap at the hub wall. At the sample nearest 10% span on each curve, every design with 16.72° of lean has lower exit loss than any design with almost no lean.

```dbslice
{
  "version": 1,
  "type": "Board",
  "id": "profiles",
  "data": { "url": "./assets/stator.json", "filterId": "cases" },
  "plots": [
    {
      "type": "LineSeries",
      "data": {},
      "layout": {
        "xLabel": "Exit loss (Yp)",
        "yLabel": "Span fraction",
        "xRange": [-0.1, 0.6],
        "yRange": [0, 1],
        "legendTitle": "Lean (°)",
        "legendFormat": ".3f",
        "colourMap": ["#236b9f", "#bf5727"],
        "lineWidth": 1.5
      }
    }
  ]
}
```

Hover over a curve to highlight the same case in the scatter plot. Each profile retains its own 55 span coordinates.

## Where were the profiles measured?

The coloured plane downstream of the blades marks the sampling location. The model stays on `run_190`, the design with the highest hub loss in the 16.72° group, as you change the selection.

```dbslice
{
  "version": 1,
  "type": "Board",
  "id": "geometry",
  "data": { "url": "./assets/stator.json" },
  "plots": [
    {
      "type": "GLTFViewer",
      "data": { "url": "./assets/run_190.glb", "itemId": "run_190" },
      "layout": { "cameraDirection": [-1, 0.5, 0.5], "cameraUp": [0, 0, 1] }
    }
  ]
}
```

Drag the model to inspect the exit plane. Hold Shift and scroll to zoom.

## Source and selection

The [original analysis](https://demo.ai.dbslice.org/results/urn%3Adbslice%3Aentity%3A06fcbfad-20ac-4afd-bd59-bfa25638c15f) selected 29 of 590 designs with 100 blades and either more than 16° of lean or less than 1° in absolute value. We need intermediate angles to see how loss varies between these settings.

Model © 2026 Graham Pullan, from the [dbsliceAI sample data v1.1.0](https://github.com/dbslice/dbslice-ai-sample-data/releases/tag/v1.1.0), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
