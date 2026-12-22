// Host a board-box tree and coordinate its plots on the shared renderer.
//
// Board owns the mount target, render queue and board-local event channels.

import { Board as BaseBoard } from "board-box";
import * as d3 from "d3v7";
import { icon } from "@fortawesome/fontawesome-svg-core";
import { faDownload } from "@fortawesome/free-solid-svg-icons";
import { createCommand } from "./services/createCommand.js";
import { Scheduler, WebGLRenderEvent } from "./services/Scheduler.js";
import { PlotInteractionController } from "./ui/PlotInteractionController.js";

class Board extends BaseBoard {
  constructor(options) {
    options ||= {};
    super(options);

    // Register the order update before any plot subscribes to the render pass.
    const render = new WebGLRenderEvent({ flag: true, state: false });
    render.subscribe(this.webGLRenderOrderUpdate.bind(this));
    const setTrafficLight = createCommand(this, this.setTrafficLightColor, "green");
    const scheduler = new Scheduler(render);
    const plotInteractions = new PlotInteractionController(this);

    this.downloadIcon = options.downloadIcon === undefined ? true : options.downloadIcon;
    this.sharedState = {
      ...this.sharedState,
      state: { trafficLight: "green" },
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

  make() {
    if (this.removed || this._mount) {
      return;
    }

    // board-box renames and styles the caller's element in place. Save the
    // original attributes before mounting so remove() can return the element.
    const target = d3.select(`#${this.targetId}`);
    this._mount = {
      target,
      id: target.attr("id"),
      className: target.attr("class"),
      style: target.attr("style"),
    };
    super.make();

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

  toJson() {
    const board = super.toJson();
    board.position.downloadIcon = this.downloadIcon;
    return board;
  }

  remove() {
    if (this.removed) {
      return;
    }

    this.removed = true;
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
      target.on("click.dbslice", null);
      if (!this.fixed) {
        target.interrupt().on(".zoom", null).property("__zoom", null);
      }
      modal?.remove();
      toolbar?.remove();
      target.attr("id", id).attr("class", className).attr("style", style);
      this._mount = null;
    }

    this._unregister?.(mounted);
    this._unregister = null;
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
    this.sharedState.services.plotInteractions.openBoardPlotGroupSelector(this);
  }

  positionPlotGroup() {}

  webGLRenderOrderUpdate() {
    const board = globalThis.document?.getElementById(this.id);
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
    const renderer = this.sharedStateByAncestorId?.context?.services?.renderer;
    if (!renderer) {
      return;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
  }

  setTrafficLightColor(status) {
    if (status == "fetching") {
      this.fetchCount++;
    }
    if (status == "fetched") {
      this.fetchCount--;
    }

    const board = d3.select(`#${this.id}`);
    const colour = this.fetchCount > 0 ? "yellow" : "green";
    board.select(".board-traffic-light").attr("fill", colour);
  }
}

export { Board };
