// Mount one fixed board in a Markdown section. Layout belongs to the section,
// while the open document supplies the data, filter and shared canvas.

import { validateGLB } from "../../src/figures/validateGLB.js";
import { frameGLTF } from "../../src/renderers/GLTFRenderer.js";
import { checkPlots } from "./boardSpec.js";

const zero = { top: 0, right: 0, bottom: 0, left: 0 };
let nextTarget = 0;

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

function fit(board, target, width, maxHeight) {
  const stacked = width < 340 * board.boxes.length;
  const gap = 16;
  const count = board.boxes.length;
  const columns = stacked ? 1 : count;
  const height = Math.min(maxHeight, Math.max(280, Math.round(width * 0.64)));
  board.width = width;
  board.height = stacked ? count * (height + gap) - gap : height;
  target.style.width = width + "px";
  target.style.height = board.height + "px";
  board.boxes.forEach((box, i) => {
    box.width = (width - (columns - 1) * gap) / columns;
    box.height = height;
    box.x = stacked ? 0 : i * (box.width + gap);
    box.y = stacked ? i * (height + gap) : 0;
  });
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
    this.target.id = "dbslice-target-" + nextTarget++;
    frame.addEventListener("wheel", event => {
      if (!event.shiftKey) {
        event.stopPropagation();
      }
    }, { capture: true, passive: true });

    // Obsidian can run the processor before the section joins the document.
    // board-box needs a connected target with a measurable width.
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
      } else if (this.board && this.board.width !== frame.clientWidth) {
        this.layout();
        this.board.update();
      }
    };
    this.observer = new ResizeObserver(resize);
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
    if (model) {
      const bytes = await readAsset(spec.plots[0].data.url, signal);
      signal.throwIfAborted();
      validateGLB(bytes);
      this.url = URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }));
    }
    // A tab can disappear while either vault read is outstanding.
    if (!frame.isConnected || !frame.clientWidth) {
      await new Promise(resolve => { this.resume = resolve; });
      signal.throwIfAborted();
    }
    note.start(table.items);
    if (model) {
      frame.classList.add("dbslice-model");
      this.canvas = note.attachCanvas(frame);
    }
    const filter = model ? null : note.filterFor(spec);
    const plots = components(spec, filter, table.series, this.url);
    const board = this.board = note.context.addBoardFromJson({
      position: { targetId: target.id },
      options: { fixed: true, downloadIcon: false },
      boxes: plots.map(component => ({
        options: { fixed: true, componentMargin: zero },
        component,
      })),
    });

    this.layout();
    board.make();
    if (model) {
      const viewer = board.boxes[0].component;
      await viewer.update();
      signal.throwIfAborted();
      if (viewer.modelRoot) {
        // Do not carry residual drag motion into a reset. Fit the current pane width.
        viewer.controls.enableDamping = false;
        button(controls, "Reset view", () => {
          frameGLTF(viewer.camera, viewer.controls, viewer.modelRoot, viewer.layout.cameraDirection);
          viewer.requestRender();
        });
      }
    } else {
      this.unlink = linkSelection(board, controls, spec, filter, table);
    }
  }

  layout() {
    const height = this.canvas ? 440 : this.board.boxes.length > 1 ? 320 : 390;
    fit(this.board, this.target, this.frame.clientWidth, height);
    if (this.canvas) {
      this.note.context.resizeCanvas();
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
    if (this.board) {
      this.note.context.removeBoard(this.board);
    }
    this.canvas?.remove();
    if (this.url) {
      URL.revokeObjectURL(this.url);
    }
    this.element.remove();
    this.detach?.();
  }
}
