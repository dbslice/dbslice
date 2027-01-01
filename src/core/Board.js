// Host a board-box tree and coordinate its plots on the shared renderer.
//
// Board owns the mount target, render queue and board-local event channels.
// Embedded boards lay out their top-level boxes in the flow of a document.

import { Board as BaseBoard } from "board-box";
import * as d3 from "d3v7";
import { icon } from "@fortawesome/fontawesome-svg-core";
import { faDownload, faPlus } from "@fortawesome/free-solid-svg-icons";
import { createItemBox } from "./composition/createItemBox.js";
import { createCommand } from "./services/createCommand.js";
import { Scheduler, WebGLRenderEvent } from "./services/Scheduler.js";
import { PlotInteractionController } from "./ui/PlotInteractionController.js";
import { openAddPlotDialog } from "./ui/addPlotDialog.js";

function gridLayout({ columns = 2, gap = 16, height = 320, minColumnWidth = 320 } = {}) {
  if (!Number.isSafeInteger(columns) || columns < 1) {
    throw new RangeError("Expected a positive integer for layout.columns.");
  }
  if (!Number.isFinite(gap) || gap < 0) {
    throw new RangeError("Expected a nonnegative layout.gap.");
  }
  if (![height, minColumnWidth].every(size => Number.isFinite(size) && size > 0)) {
    throw new RangeError("Expected positive values for layout.height and layout.minColumnWidth.");
  }
  return { columns, gap, height, minColumnWidth };
}

function gridCells(boardWidth, layout, limit) {
  const { columns, height, gap, minColumnWidth } = gridLayout(layout);
  const available = Math.floor((boardWidth + gap) / (minColumnWidth + gap));
  const count = Math.max(1, Math.min(limit, columns, available));
  const width = (boardWidth - (count - 1) * gap) / count;
  return { count, width, height, gap };
}

// The dashboard uses this grid once to position plots without coordinates.
// An embedded board repeats the arrangement whenever its host changes width.
function arrangeGrid(boxes, boardWidth, layout, top = 0) {
  const { count, width, height, gap } = gridCells(boardWidth, layout, boxes.length);
  boxes.forEach((box, index) => {
    box.width = width;
    box.height = height;
    box.x = (index % count) * (width + gap);
    box.y = top + Math.floor(index / count) * (height + gap);
  });
  const rows = Math.ceil(boxes.length / count);
  return top + rows * height + Math.max(0, rows - 1) * gap;
}

function positionChanged({ initialPosition, untransformed }) {
  // Undoing board zoom can introduce a fractional pixel of rounding error.
  return !initialPosition || Object.keys(untransformed).some(key =>
    Math.abs(untransformed[key] - initialPosition[key]) > 1e-6
  );
}

function plotSpecs(parent, embedded) {
  let boxes = parent.boxes;
  if (parent.autoLayout) {
    const children = new Map(boxes.map(box => [box.id, box]));
    boxes = parent.boxInsertOrder.map(id => children.get(id));
  }
  boxes = boxes.filter(box => box.persist !== false);
  // Once a plot moves, preserve its neighbours' positions on reopening.
  const positioned = !embedded && !parent.autoLayout && boxes.some(positionChanged);
  return boxes.map(box => {
    if (!box.component?.toSpec) {
      throw new TypeError("Cannot save a custom box without a plot declaration.");
    }
    const plot = box.component.toSpec();
    if (positioned) {
      plot.position = { ...box.untransformed };
    } else if (box.specPosition) {
      plot.position = { ...box.specPosition };
    }
    const children = plotSpecs(box, embedded);
    if (box.hasDeclaredChildren || children.length) {
      plot.plots = children;
    }
    return plot;
  });
}

class Board extends BaseBoard {
  static fromSpec(spec, boxes, { assets, embedded } = {}) {
    const automatic = [];
    let right = 0;
    let bottom = 0;
    for (const box of boxes) {
      if (box.specPosition?.x === undefined) {
        automatic.push(box);
      } else {
        right = Math.max(right, box.x + box.width);
        bottom = Math.max(bottom, box.y + box.height);
      }
    }
    const width = spec.position?.width ?? Math.max(960, right);
    if (automatic.length) {
      const top = automatic.length === boxes.length ? 0 : bottom + (spec.layout?.gap ?? 16);
      bottom = arrangeGrid(automatic, width, spec.layout, top);
    }
    const height = spec.position?.height ?? (bottom || 320);
    const board = new Board({ width, height, boxes, embedded, layout: spec.layout });
    board.specId = spec.id;
    board.specPosition = spec.position;
    board.specLayout = spec.layout;
    board.sessionAssets = assets;
    board.showPlotGroupModalOnStart = false;
    for (const box of board.getAllBoxes) {
      box.initialPosition = { x: box.x, y: box.y, width: box.width, height: box.height };
    }
    return board;
  }

  constructor(options) {
    options ||= {};
    super(options);

    this.embedded = options.embedded === true;
    if (this.embedded) {
      this.fixed = true;
      this.layout = gridLayout(options.layout);
    }

    // Register the order update before any plot subscribes to the render pass.
    const render = new WebGLRenderEvent({ flag: true, state: false });
    render.subscribe(this.webGLRenderOrderUpdate.bind(this));
    const setTrafficLight = createCommand(this, this.setTrafficLightColor, "green");
    const scheduler = new Scheduler(render);
    const plotInteractions = new PlotInteractionController(this);

    this.downloadIcon = !this.embedded && (options.downloadIcon ?? true);
    this.sharedState = {
      ...this.sharedState,
      state: { trafficLight: "green", embedded: this.embedded },
      services: { scheduler, plotInteractions, createItemBox },
      events: {
        boxes: { update: this.sharedState.requestUpdateBoxes },
        webgl: { render },
        ui: { setTrafficLight },
      },
    };
    this.fetchCount = 0;
    this.removed = false;
    this._mount = null;
  }

  make(element) {
    if (this.removed || this._mount) {
      return;
    }

    // board-box renames and styles the caller's element in place. Save the
    // original attributes before mounting so remove() can return the element.
    const node = element ?? this.ownerDocument.getElementById(this.targetId);
    if (!node?.isConnected) {
      throw new Error("A board needs a connected target element.");
    }
    if (this.sharedState.ownerDocument && node.ownerDocument !== this.sharedState.ownerDocument) {
      throw new Error("Mount the board in the same window as its WebGL manager.");
    }
    // When the caller passed the element directly, remember where to reopen it.
    if (node.id) {
      this.targetId = node.id;
    }
    const target = d3.select(node);
    this._mount = {
      target,
      id: target.attr("id"),
      className: target.attr("class"),
      style: target.attr("style"),
      width: node.style.width,
    };
    super.make(node);

    if (this.embedded) {
      // Leave ordinary scrolling to the page. Shift-wheel reaches plot zoom controls.
      target.on("wheel.dbslice", (event) => {
        if (!event.shiftKey) {
          event.stopPropagation();
        }
      }, { capture: true, passive: true });
      return;
    }

    if (!this.sessionAssets) {
      this.ensureModal();
    }
    target.on("click.dbslice", this.boardClick.bind(this));

    const toolbar = target.append("div")
      .attr("class", "board-top-right-container")
      .style("position", "absolute")
      .style("z-index", "2")
      .style("top", "3px")
      .style("right", "3px")
      .style("display", "flex")
      .style("align-items", "center")
      .style("pointer-events", "auto")
      .style("border", "1px solid #ded9cf")
      .style("border-radius", "4px")
      .style("background-color", "white")
      .style("padding", "2px")
      .on("click mousedown dblclick", event => event.stopPropagation());
    this._mount.toolbar = toolbar;

    const trafficLight = toolbar.append("div")
      .attr("class", "board-traffic-light-container plot-icons");
    trafficLight.append("svg")
      .attr("width", 20)
      .attr("height", 20)
      .style("display", "block")
      .append("circle")
      .attr("class", "board-traffic-light")
      .attr("cx", 10)
      .attr("cy", 10)
      .attr("r", 4)
      .attr("fill", "green");

    const icons = toolbar.append("div")
      .attr("class", "board-icons-container plot-icons");
    if (this.downloadIcon) {
      icons.append("button")
        .attr("class", "plot-icon dbslice-board-button")
        .attr("type", "button")
        .attr("aria-label", "Download board JSON")
        .attr("title", "Download board JSON")
        .html(icon(faDownload).html)
        .on("click", () => this.downloadJson());
    }

    if (this.sessionAssets) {
      toolbar.append("button")
        .attr("class", "dbslice-board-button")
        .attr("type", "button")
        .attr("aria-label", "Add plot")
        .attr("aria-haspopup", "dialog")
        .attr("title", "Add plot")
        .html(icon(faPlus).html)
        .on("click", () => this.boardClick());
    }

    if (this.showPlotGroupModalOnStart) {
      this.plotGroupModal();
    }
  }

  observeLayout(node) {
    const observer = new node.ownerDocument.defaultView.ResizeObserver(() => {
      if (this.removed) {
        return;
      }
      if (this.width !== node.clientWidth) {
        this.update();
      } else if (this._mount.observingParents) {
        this.sharedState.services.scheduler.markDirty();
      }
    });
    this._mount.observer = observer;
    this._mount.observingParents = false;
    observer.observe(node);
  }

  // Content above the board can move every WebGL viewport without changing
  // the board's width. Share the host observer while any WebGL plot is mounted.
  observeReflow(active) {
    const mount = this._mount;
    if (!mount?.observer || mount.observingParents === active) {
      return;
    }
    mount.observingParents = active;
    const node = mount.target.node();
    if (!active) {
      mount.observer.disconnect();
      mount.observer.observe(node);
      return;
    }
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      mount.observer.observe(parent);
    }
  }

  update() {
    if (this.embedded) {
      if (!this._mount) {
        return;
      }
      const { target, observer, width, className } = this._mount;
      if (!observer) {
        // board-box sets pixel dimensions before calling update() on first mount.
        target.style("width", width || null);
        if (className) {
          target.classed(className, true);
        }
        this.observeLayout(target.node());
      }
      this.width = target.node().clientWidth;
      if (!this.width) {
        // A hidden pane still needs to clear its former area on the shared canvas.
        this.sharedState.services.scheduler.markDirty();
        return;
      }
      this.arrangeBoxes();
      target.style("height", `${this.height}px`);
    }
    super.update();
  }

  arrangeBoxes() {
    this.height = arrangeGrid(this.boxes, this.width, this.layout);
  }

  toSpec() {
    if (this.specId === undefined) {
      throw new TypeError("Use toJson() for boards created without a session declaration.");
    }
    const spec = { id: this.specId, plots: plotSpecs(this, this.embedded) };
    if (this.specPosition) {
      spec.position = { ...this.specPosition };
    }
    if (this.specLayout) {
      spec.layout = { ...this.specLayout };
    }
    return spec;
  }

  toJson() {
    if (this.specId !== undefined) {
      return this.toSpec();
    }
    const board = super.toJson();
    board.position.downloadIcon = this.downloadIcon;
    if (this.embedded) {
      board.options = { embedded: true, layout: { ...this.layout } };
    }
    return board;
  }

  remove() {
    if (this.removed) {
      return;
    }

    this.removed = true;
    this.sessionAssets?.dispose();
    this._mount?.observer?.disconnect();
    this.sharedState.preventZoom = true;
    this.sharedState.services.scheduler.stop();

    // A late fetch or queued command must no longer reach the board's DOM,
    // even during child teardown. These channels belong only to this board.
    const { boxes, webgl, ui } = this.sharedState.events;
    boxes.update.observers.length = 0;
    webgl.render.observers.length = 0;
    ui.setTrafficLight.observers.length = 0;
    boxes.update.state = { boxesToAdd: [], boxesToRemove: [] };
    this.fetchCount = 0;

    for (const box of [...this.boxes]) {
      this.removeBox(box.id);
    }

    const mounted = this._mount !== null;
    if (mounted) {
      const { target, id, className, style, modal, toolbar } = this._mount;
      target.on(".dbslice", null);
      if (!this.fixed) {
        target.interrupt().on(".zoom", null).property("__zoom", null);
      }
      modal?.remove();
      this._mount.dialog?.remove();
      toolbar?.remove();
      // Editors may detach a section before teardown. In that case board-box
      // has disposed the plots but document lookups cannot remove their nodes.
      if (!target.node().isConnected) {
        target.selectAll(":scope > .board-box").remove();
      }
      target.attr("id", id).attr("class", className).attr("style", style);
      this._mount = null;
    }

    this._unregister?.(mounted);
    this._unregister = null;
    delete this.sharedState.ownerDocument;
    delete this.sharedStateByAncestorId.context;
  }

  // Embedded boards only need a dialog when an author enables a plot action
  // and a reader opens it. The board owns the dialog for the rest of its mount.
  ensureModal() {
    if (!this._mount) {
      return {};
    }
    if (!this._mount.modal) {
      const modal = this._mount.target.append("div")
        .attr("class", "modal")
        .attr("id", `${this.id}-modal`)
        .on("click mousedown wheel", event => event.stopPropagation());
      this._mount.modal = modal;
      this._mount.modalContent = modal.append("div")
        .attr("class", "modal-content")
        .attr("id", `${this.id}-modal-content`);
    }
    const { modal, modalContent } = this._mount;
    return { modal, modalContent };
  }

  boardClick() {
    if (this.sessionAssets) {
      if (!this._mount.dialog?.open) {
        const mount = this._mount;
        const dialog = openAddPlotDialog(this, mount.target.node());
        mount.dialog = dialog;
        dialog.addEventListener("close", () => {
          if (mount.dialog === dialog) {
            mount.dialog = null;
          }
        });
      }
    } else if (this.plotGroupDrop) {
      this.positionPlotGroup();
    } else {
      this.plotGroupModal();
    }
  }

  insertPlot(box) {
    this.placePlot(box);
    try {
      this.sharedState.events.boxes.update.state = { boxesToAdd: [box], boxesToRemove: [] };
    } catch (error) {
      // board-box attaches the box before mounting its drawing surface.
      if (this.boxes.includes(box)) {
        this.removeBox(box.id);
      }
      throw error;
    }
  }

  // Fill empty cells in the current viewport. Leave moved neighbours alone.
  placePlot(box) {
    const { count, width, height, gap } = gridCells(this.width, this.specLayout, Infinity);
    const top = this._mount.toolbar.node().offsetHeight + 8;
    box.width = width;
    box.height = Math.min(height, Math.max(160, this.height - top));
    for (let y = top; y + box.height <= this.height; y += box.height + gap) {
      for (let column = 0; column < count; column++) {
        const x = column * (box.width + gap);
        const overlaps = this.boxes.some(other =>
          x < other.x + other.width && x + box.width > other.x &&
          y < other.y + other.height && y + box.height > other.y
        );
        if (!overlaps) {
          box.x = x;
          box.y = y;
          return;
        }
      }
    }
    // Keep the new title within reach when the visible area is already full.
    const offset = (this.boxes.length % 6) * 24;
    box.x = Math.min(offset, this.width - box.width);
    box.y = top + Math.min(offset, Math.max(0, this.height - top - box.height));
  }

  plotGroupModal() {
    this.sharedState.services.plotInteractions?.openBoardPlotGroupSelector(this);
  }

  positionPlotGroup() {}

  webGLRenderOrderUpdate() {
    const board = this.ownerDocument?.getElementById(this.id);
    if (!board) {
      return;
    }

    const boxOrder = new Map();
    board.querySelectorAll(".board-box").forEach((box, index) => {
      boxOrder.set(box.id, index);
    });

    // Sort mounted plots in DOM order. Observers for the same box keep their
    // subscription order and other listeners stay in their original slots.
    const { observers } = this.sharedState.events.webgl.render;
    const isMounted = (entry) => boxOrder.has(entry.data?.boxId);
    const plots = observers.filter(isMounted);
    this.observeReflow(plots.length > 0);
    plots.sort((a, b) => boxOrder.get(a.data.boxId) - boxOrder.get(b.data.boxId));

    let nextPlot = 0;
    observers.forEach((entry, index) => {
      if (isMounted(entry)) {
        observers[index] = plots[nextPlot];
        nextPlot++;
      }
    });
  }

  customOnUpdateEnd() {
    this.sharedState.events.webgl.render.state = true;
  }

  clearWebGLRenderer() {
    // The shared drawing buffer must include the other boards after a clear.
    this.sharedState.events.webgl.render.manager?.redraw();
  }

  setTrafficLightColor(status) {
    if (status == "fetching") {
      this.fetchCount++;
    }
    if (status == "fetched") {
      this.fetchCount--;
    }

    const board = d3.select(this.ownerDocument?.getElementById(this.id));
    const colour = this.fetchCount > 0 ? "yellow" : "green";
    board.select(".board-traffic-light").attr("fill", colour);
  }
}

export { Board };
