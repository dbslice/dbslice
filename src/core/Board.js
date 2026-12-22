// Host a board-box tree and coordinate its plots on the shared renderer.
//
// Board owns the mount target, render queue and board-local event channels.

import { Board as bbBoard, Observable } from 'board-box';
import * as d3 from 'd3v7';
import { icon } from '@fortawesome/fontawesome-svg-core';
import { faDownload  } from '@fortawesome/free-solid-svg-icons';
import { Scheduler, WebGLRenderEvent } from './services/Scheduler.js';
import { PlotInteractionController } from './ui/PlotInteractionController.js';

class Board extends bbBoard {
    constructor(options) {
        if (!options) { options={} };
        super(options);
        const requestWebGLRender = new WebGLRenderEvent({ flag: true, state: false });
        requestWebGLRender.subscribe(this.webGLRenderOrderUpdate.bind(this));
        const requestSetTrafficLightColor = new Observable({flag:false, state:"green"});
        requestSetTrafficLightColor.subscribe( this.setTrafficLightColor.bind(this) );
        const scheduler = new Scheduler(requestWebGLRender);
        const plotInteractions = new PlotInteractionController(this);
        if (options.downloadIcon === undefined) {
            this.downloadIcon = true;
        } else {
            this.downloadIcon = options.downloadIcon;
        }
        this.sharedState = {
            ...this.sharedState,
            state: {
                trafficLight: "green"
            },
            services: {
                scheduler,
                plotInteractions
            },
            events: {
                boxes: {
                    update: this.sharedState.requestUpdateBoxes
                },
                webgl: {
                    render: requestWebGLRender
                },
                ui: {
                    setTrafficLight: requestSetTrafficLightColor
                }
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
        // board-box renames and styles the caller's element in place.
        const target = d3.select(`#${this.targetId}`);
        this._mount = {
            target,
            id: target.attr("id"),
            className: target.attr("class"),
            style: target.attr("style")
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
        const boardTopRightContainer = target.append("div")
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
        this._mount.toolbar = boardTopRightContainer;
        const boardIconsContainer = boardTopRightContainer.append("div")
            .attr("class", "board-icons-container plot-icons");
        const boardTafficLightContainer = boardTopRightContainer.append("div")
            .attr("class", "board-traffic-light-container plot-icons")
            .style("width", "20px")
            .style("height", "20px");

        if (this.downloadIcon) {
            boardIconsContainer.append("div")
                .attr("class", "plot-icon")
                .style("display", "flex")
                .style("justify-content", "center")
                .style("align-items", "center")
                .style("border-radius", "4px")
                .style("background-color", "lightgrey" )
                .style("width", "20px")
                .style("height", "20px")
                .html(icon(faDownload).html)
                .on("click", (event) => {
                    event.stopPropagation();
                    this.downloadJson();
                });
        }

        boardTafficLightContainer.append("svg")
            .append("circle")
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

        // These channels belong only to this board. A late fetch or queued
        // command must no longer reach its DOM, even during child teardown.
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
        //console.log("board click");
        if (!this.plotGroupDrop) {
            this.plotGroupModal();
        } else {
            this.positionPlotGroup();
        }
        //console.log("downloading json");
        //this.downloadJson();
    }

    plotGroupModal() {
        this.sharedState.services.plotInteractions.openBoardPlotGroupSelector(this);
    }

    positionPlotGroup() {
    }

    webGLRenderOrderUpdate() {
        const board = globalThis.document?.getElementById(this.id);
        if (!board) {
            return;
        }
        const order = new Map();
        board.querySelectorAll(".board-box").forEach((box, index) => order.set(box.id, index));

        // Sort only mounted plots. Other listeners keep their original slots,
        // and multiple observers for one box keep their subscription order.
        const { observers } = this.sharedState.events.webgl.render;
        const mounted = (entry) => order.has(entry.data?.boxId);
        const plots = observers.filter(mounted);
        plots.sort((a, b) => order.get(a.data.boxId) - order.get(b.data.boxId));
        let next = 0;
        observers.forEach((entry, index) => {
            if (mounted(entry)) {
                observers[index] = plots[next++];
            }
        });
    }

    customOnUpdateEnd() {
        const requestWebGLRender = this.sharedState.events.webgl.render;
        requestWebGLRender.state = true;
    }

    clearWebGLRenderer() {
        const renderer = this.sharedStateByAncestorId?.context?.services?.renderer;
        if (!renderer) return;
        renderer.setClearColor(0x000000, 0); 
        renderer.clear();
    }

    setTrafficLightColor(status) {
        if (status == "fetching") this.fetchCount++;
        if (status == "fetched") this.fetchCount--;
        const board = d3.select(`#${this.id}`);
        if (this.fetchCount > 0) {
            board.select(".board-traffic-light").attr("fill","yellow");
        } else {
            board.select(".board-traffic-light").attr("fill", "green");
        }
    }

}

export { Board };
