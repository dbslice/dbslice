// Host a board-box tree and coordinate its plots on the shared renderer.
//
// Board owns the mount target, render queue and board-local event channels.
// Embedded boards lay out their top-level boxes in the flow of a document.

import { Board as BaseBoard } from "board-box";
import * as d3 from "d3v7";
import { icon } from "@fortawesome/fontawesome-svg-core";
import { faDownload } from "@fortawesome/free-solid-svg-icons";
import { createCommand } from "./services/createCommand.js";
import { Scheduler, WebGLRenderEvent } from "./services/Scheduler.js";
import { PlotInteractionController } from "./ui/PlotInteractionController.js";

function embeddedLayout({ columns = 2, gap = 16, height = 320, minColumnWidth = 320 } = {}) {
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

class Board extends BaseBoard {
  constructor(options) {
    options ||= {};
    super(options);

    this.embedded = options.embedded === true;
    if (this.embedded) {
      this.fixed = true;
      this.layout = embeddedLayout(options.layout);
    }

    // Register the order update before any plot subscribes to the render pass.
    const render = new WebGLRenderEvent({ flag: true, state: false });
    render.subscribe(this.webGLRenderOrderUpdate.bind(this));
    const setTrafficLight = createCommand(this, this.setTrafficLightColor, "green");
    const scheduler = new Scheduler(render);
    const plotInteractions = this.embedded ? null : new PlotInteractionController(this);

    this.downloadIcon = !this.embedded && (options.downloadIcon ?? true);
    this.sharedState = {
      ...this.sharedState,
      state: { trafficLight: "green", embedded: this.embedded },
      services: { scheduler, plotInteractions },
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

      const observer = new node.ownerDocument.defaultView.ResizeObserver(() => {
        if (!this.removed && this.width !== node.clientWidth) {
          this.update();
        }
      });
      this._mount.observer = observer;
      observer.observe(node);
      return;
    }

    this._mount.modal = target.append("div")
      .attr("class", "modal")
      .attr("id", `${this.id}-modal`)
      .on("click mousedown wheel", (event) => {
        event.stopPropagation();
      });
    this._mount.modal.append("div")
      .attr("class", "modal-content")
      .attr("id", `${this.id}-modal-content`);
    target.on("click.dbslice", this.boardClick.bind(this));

    const toolbar = target.append("div")
      .attr("class", "board-top-right-container")
      .style("position", "absolute")
      .style("top", "3px")
      .style("right", "3px")
      .style("display", "flex")
      .style("align-items", "center")
      .style("pointer-events", "auto")
      .style("border", "1px solid lightgrey")
      .style("border-radius", "4px")
      .style("background-color", "white")
      .style("padding", "2px");
    this._mount.toolbar = toolbar;

    const icons = toolbar.append("div")
      .attr("class", "board-icons-container plot-icons");
    const trafficLight = toolbar.append("div")
      .attr("class", "board-traffic-light-container plot-icons")
      .style("width", "20px")
      .style("height", "20px");

    if (this.downloadIcon) {
      icons.append("div")
        .attr("class", "plot-icon")
        .style("display", "flex")
        .style("justify-content", "center")
        .style("align-items", "center")
        .style("border-radius", "4px")
        .style("background-color", "lightgrey")
        .style("width", "20px")
        .style("height", "20px")
        .html(icon(faDownload).html)
        .on("click", (event) => {
          event.stopPropagation();
          this.downloadJson();
        });
    }

    trafficLight.append("svg").append("circle")
      .attr("class", "board-traffic-light")
      .attr("cx", 10)
      .attr("cy", 10)
      .attr("r", 8)
      .attr("fill", "green");

    if (this.showPlotGroupModalOnStart) {
      this.plotGroupModal();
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
    const { columns, height, gap, minColumnWidth } = this.layout;
    const available = Math.floor((this.width + gap) / (minColumnWidth + gap));
    const count = Math.max(1, Math.min(this.boxes.length, columns, available));
    const rows = Math.ceil(this.boxes.length / count);
    const width = (this.width - (count - 1) * gap) / count;
    this.height = rows * height + Math.max(0, rows - 1) * gap;

    // Only the board's direct children share this grid. Nested boxes retain
    // their own sizing rules and the same plot instances across resizes.
    this.boxes.forEach((box, index) => {
      box.width = width;
      box.height = height;
      box.x = (index % count) * (width + gap);
      box.y = Math.floor(index / count) * (height + gap);
    });
  }

  toJson() {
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

  boardClick() {
    if (this.plotGroupDrop) {
      this.positionPlotGroup();
    } else {
      this.plotGroupModal();
    }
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
