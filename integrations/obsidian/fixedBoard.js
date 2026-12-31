// Mount an embedded board when its Markdown section and local data are ready.
//
// FixedBoard owns this section's controls and attachment URL. The board
// handles resizing and scrolling within its shared drawing surface.

import { validateGLB } from "../../src/figures/validateGLB.js";
import { checkPlots } from "./boardSpec.js";

const zero = { top: 0, right: 0, bottom: 0, left: 0 };

function append(parent, tag, className) {
  const element = parent.ownerDocument.createElement(tag);
  if (className) {
    element.className = className;
  }
  parent.append(element);
  return element;
}

function button(parent, label, action) {
  const control = append(parent, "button");
  control.type = "button";
  control.textContent = label;
  control.addEventListener("click", action);
  return control;
}

function components(spec, filter, series, modelUrl) {
  return spec.plots.map(({ type, data, layout }) => {
    if (type === "GLTFViewer") {
      return { type, data: { url: modelUrl }, layout: { ...layout, margin: zero } };
    }
    const filterId = filter.id;
    if (type === "LineSeries") {
      const cSet = [...new Set(series.map(profile => profile.cKey))];
      return { type, data: {}, layout: { ...layout, filterId, cSet, panZoom: false } };
    }
    return { type, data: { ...data, filterId }, layout: { ...layout, noAxesAutoScale: true } };
  });
}

// Initialise from the current selection, even if this section appeared late.
function linkSelection(board, controls, spec, filter, table) {
  const histogram = spec.plots.find(plot => plot.type === "MetaDataHistogram");
  const lines = board.boxes.map(box => box.component)
    .filter(plot => plot.componentType === "LineSeries");
  const presets = new Map();
  let dimId;
  if (histogram) {
    dimId = filter.continuousProperties.indexOf(histogram.data.property);
    function preset(label, range) {
      const control = button(controls, label, () => {
        filter.requestSetContinuousFilterRange.state = { dimId, range, brushing: false };
      });
      presets.set(control, range);
    }
    preset("All cases", []);
    if (histogram.state?.range?.length) {
      preset("Saved range", histogram.state.range);
    }
  }
  const count = append(controls, "output");
  function update({ itemIds }) {
    const selected = new Set(itemIds);
    for (const plot of lines) {
      plot.data = { series: table.series.filter(profile => selected.has(profile.itemId)) };
      plot.requestUpdate();
    }
    count.textContent = selected.size + " of " + table.items.length + " cases";
    const active = filter.continuousFilterSelectedRanges[dimId] ?? [];
    for (const [control, range] of presets) {
      control.setAttribute("aria-pressed", active[0] === range[0] && active[1] === range[1]);
    }
  }
  const selection = filter.itemIdsInFilter;
  update(selection.state);
  const token = selection.subscribe(update);
  return () => selection.unsubscribeById(token);
}

export class FixedBoard {
  constructor(block, documents) {
    this.spec = block.figure;
    this.docId = block.docId;
    this.sourcePath = block.sourcePath;
    this.abort = new AbortController();
    const element = this.element = append(block.containerEl, "div", "dbslice-board");
    element.dataset.boardId = this.spec.id;
    this.controls = append(element, "div", "dbslice-board-controls");
    const frame = this.frame = append(element, "div", "dbslice-board-frame");
    this.target = append(frame, "div");

    // Obsidian can run the processor before the section joins the document.
    // Observe it only until the embedded board takes over sizing.
    const resize = () => {
      if (!frame.isConnected || !frame.clientWidth || this.abort.signal.aborted) {
        return;
      }
      if (!this.ready) {
        this.ready = this.mount(documents, block.readAsset).catch(error => {
          if (!this.abort.signal.aborted) {
            this.destroy();
            block.showError(error.message);
          }
        });
      } else if (this.resume) {
        this.resume();
        this.resume = null;
      }
    };
    const win = frame.ownerDocument.defaultView ?? window;
    this.observer = new win.ResizeObserver(resize);
    this.observer.observe(frame);
    resize();
  }

  async mount(documents, readAsset) {
    const { spec, frame, target, controls } = this;
    const { signal } = this.abort;
    const note = this.note = documents.attach(this);
    const table = await note.table;
    signal.throwIfAborted();
    checkPlots(spec, table);
    const model = spec.plots[0].type === "GLTFViewer";
    let modelUrl;
    if (model) {
      const { Blob, URL } = frame.ownerDocument.defaultView;
      const bytes = await readAsset(spec.plots[0].data.url, signal);
      signal.throwIfAborted();
      validateGLB(bytes);
      const blob = new Blob([bytes], { type: "model/gltf-binary" });
      modelUrl = URL.createObjectURL(blob);
      signal.addEventListener("abort", () => URL.revokeObjectURL(modelUrl), { once: true });
    }
    // A tab can disappear while either vault read is outstanding.
    if (!frame.isConnected || !frame.clientWidth) {
      await new Promise(resolve => { this.resume = resolve; });
      signal.throwIfAborted();
    }
    this.observer.disconnect();
    note.start(table.items);
    let height = spec.plots.length > 1 ? 320 : 390;
    if (model) {
      frame.classList.add("dbslice-model");
      height = 440;
    }
    const filter = model ? null : note.filterFor(spec);
    const plots = components(spec, filter, table.series, modelUrl);
    const board = this.board = note.context.addBoardFromJson({
      options: {
        embedded: true,
        layout: { columns: plots.length, gap: 16, height },
      },
      boxes: plots.map(component => ({ component })),
    });

    board.make(target);
    if (model) {
      const viewer = board.boxes[0].component;
      await viewer.update();
      signal.throwIfAborted();
      if (viewer.modelRoot) {
        button(controls, "Reset view", () => viewer.resetView());
      }
    } else {
      this.unlink = linkSelection(board, controls, spec, filter, table);
    }
  }

  destroy() {
    if (this.abort.signal.aborted) {
      return;
    }
    this.abort.abort();
    this.resume?.();
    this.observer.disconnect();
    this.unlink?.();
    this.board?.remove();
    this.element.remove();
    this.detach?.();
  }
}
