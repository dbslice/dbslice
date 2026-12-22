// Route plot commands to the components owned by this box.
//
// Box exposes the current board-box children and dispatches item selections.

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

        if (this.component) {
            this.locationForChildBoxes ??= "component-plot-area";
        }
    }

    make() {
        super.make();
        const boxDiv = d3.select(`#${this.id}`);
        boxDiv.on("click", (event)=>{
            event.stopPropagation();})
    }

    fetchDataByItemIds({ itemIds }) {
        this.selectItems({ itemIds });
    }

    fetchDataByFilter({ filterId }) {
        const filters = this.sharedStateByAncestorId?.context?.state?.filters ?? [];
        const filter = filters.find((entry) => entry.id === filterId);
        if (filter) {
            this.selectItems({ filter });
        }
    }

    selectItems(selection) {
        // A controlled group owns its generated viewers. A static group
        // passes the selection to the plots placed inside it.
        if (this.component?.itemSelection) {
            this.component.itemSelection.select(selection);
            // Viewers present in both filters keep their scenes and controls.
            if (selection.filter && this.component.ctrl) {
                for (const child of this.boxes) {
                    if (child.persist === false) {
                        child.component.bindHighlight({ filterId: selection.filter.id });
                    }
                }
            }
            return;
        }
        if (selection.filter && this.component?.filter) {
            this.component.bindFilter({ filterId: selection.filter.id });
            return;
        }
        for (const box of this.boxes) {
            box.selectItems(selection);
        }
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
