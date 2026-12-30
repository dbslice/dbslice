# dbslice figures for Obsidian

Use a `dbslice` code block to explore a figure alongside an investigation.
The plugin reads measurements in the note and local GLB models in the vault.
It requires no server or account.
Everyone who receives the Markdown can read all the embedded cases, including
those outside a saved selection.

The [figure format](../../docs/FIGURE_FORMAT.md) gives the JSON fields and
a short example to paste into a note.

## Install a local build

1. From the dbslice repository root, run `npm ci` on a fresh checkout, then
   `npm run build`.
2. Inside the vault's plugin folder, create `dbslice-figures`. With the default
   vault settings the path is `.obsidian/plugins/dbslice-figures/`.
3. Copy `main.js` and `manifest.json` from [build/obsidian](../../build/obsidian/)
   into that folder. The bundle includes the figure reader, SVG renderers and
   WebGL viewer.
4. Reload Obsidian and enable **dbslice figures** in **Settings → Community plugins**.
   See the [Obsidian sample plugin installation guide](https://github.com/obsidianmd/obsidian-sample-plugin#manually-installing-the-plugin)
   for the local installation procedure. If the note was already open when
   you enabled the plugin, close and reopen the note to render its figures.

## Try a note

Copy [stator.md](../../test/plot-tests/markdown/stator.md) and its
[assets folder](../../test/plot-tests/markdown/assets/) together into a vault
folder. The note can be renamed `Stator.md`, as in the trial vault.
Keep the model in this location relative to the note.

```text
Stator.md
assets/
  run_190.glb
```

Open the note in Reading view. The histogram opens on 16 cases. Choose **All cases**
to see all 29, then open the same note in another pane. The second pane
should still show 16. Reopening the note restores the saved selection.
Change the block in Source mode to save a different starting view.

Drag the stator model to rotate it, scroll over the model to zoom and choose
**Reset view** to return to the opening camera. The model requires WebGL 2.
If the file is missing, check the `./assets/run_190.glb` path relative to
the note, restore the file and reopen the note. Other figures remain usable.
Share the assets folder with the note so recipients receive the model as well.

Use a unique figure ID in each note. If a rendered block repeats an ID or
contains invalid data, the plugin displays a message and the original block
text. Editing the block or closing the view releases its renderer.

## Check the integration

After the build, run `node --test test/browser/obsidian.test.mjs`. This tests
the bundled plugin in Chromium with a small stand-in for the
[Obsidian plugin API](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts).
For a manual check in Obsidian, edit the prose, reopen the note and confirm
the figures still respond. Disable the plugin and reopen the note to see the
original code blocks.
