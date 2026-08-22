import { Board as bbBoard, Observable } from 'board-box';
import * as d3 from 'd3v7';
import { icon } from '@fortawesome/fontawesome-svg-core';
import { faDownload  } from '@fortawesome/free-solid-svg-icons';
import { Scheduler } from './services/Scheduler.js';
import { PlotInteractionController } from './ui/PlotInteractionController.js';
//import cloneDeep from 'lodash/cloneDeep';

class Board extends bbBoard {
    constructor(options) {
        if (!options) { options={} };
        super(options);
        const requestWebGLRender = new Observable({flag:true, state:false});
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
    }

    make() {
        super.make();
        const boardDiv = d3.select(`#${this.id}`);
        const boundBoardClick = this.boardClick.bind(this);
        boardDiv.append("div")
            .attr("class", "modal")
            .attr("id", `${this.id}-modal`)
            .on("click mousedown wheel", (event)=>{
                event.stopPropagation();
                })
            .append("div")
                .attr("class", "modal-content")
                .attr("id", `${this.id}-modal-content`);
        boardDiv.on("click", boundBoardClick);
        const boardTopRightContainer = boardDiv.append("div")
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
        const board = d3.select(`#${this.id}`);
        const allBoxIdsInDOMOrder = board.selectAll(".board-box").nodes().map( node => node.id );
        let observers = this.sharedState.events.webgl.render.observers.slice(1);
        if (observers.length == 0) {return;};
        const sortedObservers = allBoxIdsInDOMOrder.map( id => observers.find( observer => observer.data.boxId == id ) ).filter(Boolean);
        this.sharedState.events.webgl.render.observers.splice(1, sortedObservers.length, ...sortedObservers);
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
