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
3. Copy `main.js`, `manifest.json` and `styles.css` from
   [build/obsidian](../../build/obsidian/) into that folder.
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

## Try linked boards in a separate vault

After building, run the following command from the repository root with a
new or empty directory. The script copies the local plugin, [Stator.md](../../test/plot-tests/obsidian-fixed-boards/Stator.md)
and its two attachments. It leaves plugin activation to you.

```sh
node test/plot-tests/obsidian-fixed-boards/prepare.mjs "dev_notes/Stator trial"
```

Open the folder as a vault, enable **dbslice figures** and open **Stator** in
Reading view. Select **Saved range**. The scatter and exit profiles should
both show the same 16 cases. Drag the middle of the brush to move both ends
together. Hover over a profile to highlight its point. Choose **All cases**
to restore all 29. The model stays on `run_190`. Scroll over it to move down
the note, hold Shift while scrolling to zoom and drag to rotate.

The experimental `Board` blocks use the same `dbslice` fence. They are specific
to this plugin. The portable [version 1 figures](../../docs/FIGURE_FORMAT.md)
and their standalone rendering are unchanged.

- Each block names a board with `id`, a local JSON table with `data.url` and
  a list of `plots`. The table contains `items` and optional `series` keyed by
  `itemId`. All boards in a pane use the same table, read once on opening.
- Give boards the same `data.filterId` to link selections and highlights.
  Omit it or use separate names for independent selections. The histogram's
  `state.range` supplies the **Saved range** button. The trial starts with all cases.
- Each pane has its own context. Editing a section or narrowing the pane
  keeps the selection, even when plots stack. Closing the note discards it.
  Reopen the note to read a changed table.
- This trial supports `MetaDataHistogram`, `MetaDataScatter`, `LineSeries` and
  `GLTFViewer`. Give each model a board of its own. Only models need WebGL 2.
- Embedded boards share one canvas per Obsidian window, created on the first
  model. Pop-outs have their own canvas. Closing one pane leaves the others
  interactive. Closing the window or disabling the plugin releases its canvas.

To check this, open **Stator** twice in a split view. Choose **Saved range**
in one pane and leave the other on **All cases**. Scroll to each model and
rotate one. The other pane should keep its camera and its selection.

## Check the integration

After the build, run `node --test test/browser/obsidian.test.mjs`. This tests
the bundled plugin in Chromium with a small stand-in for the
[Obsidian plugin API](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts).
For a manual check in Obsidian, edit the prose, reopen the note and confirm
the figures still respond. Disable the plugin and reopen the note to see the
original code blocks.
