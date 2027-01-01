// Mount an embedded board when its Markdown section and local data are ready.
//
// FixedBoard owns this section's controls and attachment URL. The board
// handles resizing and scrolling within its shared drawing surface.

import { validateGLB } from "../../src/filters/validateGLB.js";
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
      return { type, data: { series, filterId }, layout: { ...layout, panZoom: false } };
    }
    const options = type === "MetaDataScatter" ? { ...layout, noAxesAutoScale: true } : layout;
    return { type, data: { ...data, filterId }, layout: options };
  });
}

// Initialise from the current selection, even if this section appeared late.
function linkSelection(controls, spec, filter, total) {
  const histogram = spec.plots.find(plot => plot.type === "MetaDataHistogram");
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
    count.textContent = itemIds.length + " of " + total + " cases";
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

    const element = append(block.containerEl, "div", "dbslice-board");
    this.element = element;
    element.dataset.boardId = this.spec.id;
    this.controls = append(element, "div", "dbslice-board-controls");
    const frame = append(element, "div", "dbslice-board-frame");
    this.frame = frame;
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

    const note = documents.attach(this);
    this.note = note;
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

    // A tab can disappear during a vault read. Resize resumes the mount when
    // the frame has a width again. Destroy also wakes it to observe the abort.
    if (!frame.isConnected || !frame.clientWidth) {
      await new Promise(resolve => {
        this.resume = resolve;
      });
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
    const board = note.context.addBoardFromJson({
      options: {
        embedded: true,
        layout: { columns: plots.length, gap: 16, height },
      },
      boxes: plots.map(component => ({ component })),
    });

    this.board = board;
    board.make(target);
    if (model) {
      const viewer = board.boxes[0].component;
      await viewer.update();
      signal.throwIfAborted();
      if (viewer.modelRoot) {
        button(controls, "Reset view", () => viewer.resetView());
      }
    } else {
      this.unlink = linkSelection(controls, spec, filter, table.items.length);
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
