# dbslice figures for Obsidian

Use a `dbslice` code block to place an interactive board in a note.
Link boards by giving their plots the same filter. The plugin reads measurements
in the note, local JSON tables and GLB models. It requires no server or account.
Everyone who receives the Markdown can read all the embedded cases, including
those outside a saved selection.

See [Linking plots across a note](../../README.md#linking-plots-across-a-note)
for a complete example. The plugin also accepts [version 1 figures](../../docs/FIGURE_FORMAT.md).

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

Drag the stator model to rotate it, hold Shift while scrolling to zoom and choose
**Reset view** to return to the opening camera. The model requires WebGL 2.
If the file is missing, check the `./assets/run_190.glb` path relative to
the note, restore the file and reopen the note. Other figures remain usable.
Share the assets folder with the note so recipients receive the model as well.

Use a unique figure ID in each note. If a rendered block repeats an ID or
contains invalid data, the plugin displays a message and the original block
text. Editing the block or closing the view releases its renderer.

## Try linked boards in a separate vault

After building, run the following command from the repository root with a
new or empty directory. The script copies the local plugin, two notes and their
shared `assets/stator.json` and `assets/run_190.glb` files. It leaves plugin
activation to you.

```sh
node test/plot-tests/obsidian-fixed-boards/prepare.mjs "dev_notes/Stator trial"
```

Open the folder as a vault, enable **dbslice figures** and open
[Linked](../../test/plot-tests/obsidian-fixed-boards/Linked.md) in Reading view.
The profiles and scatter start with the same 16 cases. Choose **All cases**
to restore all 29. Drag the brush to move both ends together. Hover over a
profile to highlight its point. The model stays on `run_190`.

- The last `Context` fence declares a dataset and a filter. Reading view hides
  that fence. You can move the same declarations onto any `Board` fence.
  Give plots the same `data.filterId` to share a selection. A second filter
  on the dataset supports an independent comparison.
- A histogram's `state.range` specifies the starting selection and the
  **Saved range** button restores it. The [original Stator trial](../../test/plot-tests/obsidian-fixed-boards/Stator.md)
  keeps its earlier meaning for `Board.data` blocks. It starts with all 29
  cases and offers the 16 as a preset.
- Each pane has its own context. Editing a section or narrowing the pane
  keeps the selection, even when plots stack. Closing the note discards it.
  Reopen the note to read a changed table.
- Embedded boards share one canvas per Obsidian window, created on the first
  model. Pop-outs have their own canvas. Closing one pane leaves the others
  interactive. Closing the window or disabling the plugin releases its canvas.

To check this, open **Linked** twice in a split view. Choose **All cases**
in one pane and leave the other on **Saved range**. Scroll to each model and
rotate one. The other pane should keep its camera and its selection.

## Check the integration

The plugin imports the public `dbslice` and `dbslice/markdown` entry points.
The host supplies a vault reader and a WebGL manager per application window.
All interpretation of plot specifications stays with dbslice.

After the build, run `node --test test/browser/obsidian.test.mjs`. This tests
the bundled plugin in Chromium with a small stand-in for the
[Obsidian plugin API](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts).
For a manual check in Obsidian, edit the prose, reopen the note and confirm
the figures still respond. Disable the plugin and reopen the note to see the
original code blocks.
