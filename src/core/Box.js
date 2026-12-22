import { Box as bbBox, Observable } from 'board-box';
import { createFilterPlotBox } from './composition/filterPlotRegistry.js';
import * as d3 from 'd3v7';


class Box extends bbBox {
    constructor(options) {
        if (!options) { options={} }
        options.boxesSharedStateKeys = ["boxId", "itemId"];
        super(options);
        const requestFetchDataByItemIds = new Observable({flag: false, state: {}});
        requestFetchDataByItemIds.subscribe( this.fetchDataByItemIds.bind(this) );   
        const requestFetchDataByFilter = new Observable({flag: false, state: {}});
        requestFetchDataByFilter.subscribe( this.fetchDataByFilter.bind(this) );
        const requestAddFilterPlot = new Observable({flag: false, state: {}});
        requestAddFilterPlot.subscribe( this.addFilterPlot.bind(this) );
        const requestRemovePlot = new Observable({flag: false, state: {}});
        requestRemovePlot.subscribe( this.removePlot.bind(this));

        // board-box replaces its descriptor array on every mutation.
        const owner = this;
        this.sharedState = {
            ...this.sharedState,
            state: {
                get boxes() {
                    return owner.sharedState.boxes;
                }
            },
            services: {},
            events: {
                boxes: {
                    update: this.sharedState.requestUpdateBoxes
                },
                data: {
                    fetchByItemIds: requestFetchDataByItemIds,
                    fetchByFilter: requestFetchDataByFilter
                },
                plots: {
                    addFilterPlot: requestAddFilterPlot,
                    removePlot: requestRemovePlot
                }
            }
        };

        this.locationForChildBoxes = options.locationForChildBoxes || "component-plot-area";
    }

    make() {
        super.make();
        const boxDiv = d3.select(`#${this.id}`);
        boxDiv.on("click", (event)=>{
            event.stopPropagation();})
    }

    fetchDataByItemIds(data) {
        //console.log("fetchDataByItemIds");
        const itemIds = data.itemIds;
        //console.log(itemIds);
        this.boxes.forEach( box => {
            const plot = box.component;
            //console.log(plot);
            if (plot.ctrl) {
                const fetchData = plot.ctrl.fetchData;
                fetchData.itemIds = itemIds;
                fetchData.getItemIdsFromFilter = false;
                fetchData.fetchDataNow = true;
                plot.refreshItemIds({itemIds:itemIds, brushing:false});
            } else if (plot.fetchData) {
                if (plot.fetchData.urlTemplate) {
                    plot.fetchData.getItemIdsFromFilter = false;
                    plot.handleFilterChange({itemIds:itemIds, brushing:false, noFilter:true});
                }
            }
        });
        //this.updateDescendants();
    }

    fetchDataByFilter(data) {
        //console.log("fetchDataByFilter");
        const filterId = data.filterId;
        const contextState = this.sharedStateByAncestorId?.context?.state;
        const filter = contextState?.filters?.find( f => f.id === filterId );
        if (!filter) return;
        const itemIds = filter.itemIdsInFilter.state.itemIds;
        this.boxes.forEach( box => {
            const plot = box.component;
            //console.log(plot);
            if (plot.ctrl) {
                const fetchData = plot.ctrl.fetchData;
                fetchData.itemIds = itemIds;
                fetchData.getItemIdsFromFilter = true;
                fetchData.fetchDataNow = true;
                plot.refreshItemIds({itemIds:itemIds, brushing:false});
            } else if (plot.fetchData) {
                if (plot.fetchData.urlTemplate) {
                    plot.fetchData.getItemIdsFromFilter = true;
                    plot.handleFilterChange({itemIds:itemIds, brushing:false});
                }
            }
        });
    }

    addFilterPlot(data) {
        const box = createFilterPlotBox({
            BoxClass: this.constructor,
            plotType: data.plotType,
            filterId: data.filterId,
            dataProperties: data.dataProperties
        });
        if (!box) return;
        this.updateBoxes({boxesToAdd:[box], boxesToRemove:[]});
    }

    removePlot(data) {
        //console.log("removePlot");
        //console.log(data);
        const idToRemove = data.id;
        this.updateBoxes({boxesToAdd:[], boxesToRemove:[idToRemove]});
    }

    customOnUpdateEnd() {
        const requestWebGLRender = this.sharedStateByAncestorId?.[this.boardId]?.events?.webgl?.render;
        if (requestWebGLRender) requestWebGLRender.state = true;
    }
    

}

export { Box };
