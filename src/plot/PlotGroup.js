import { Plot } from './Plot.js';
import { Box } from '../core/Box.js';
import { getComponentFromType } from './getComponentFromType.js';

class PlotGroup extends Plot {

    constructor(options) {
		if (!options) { options={} }
		super(options);
        this.ctrl = options.ctrl || null;
        this.componentType = options.componentType || "PlotGroup";
    }

    createPlotArea() {
        this.addPlotAreaDiv();
        const plotArea = this.plotAreaSel;
        plotArea
            .style("will-change", "transform")
            .style("overflow", "hidden")
            .style("overflow-y", "auto");
        plotArea.on("scroll", this.handleScroll.bind(this));
    }

    initBindings() {
        this.boxState.sharedCamera ??= {position:null, rotation:null, zoom:null};
        this.checkForCtrl();
    }

    async doUpdate() {
        this.updatePlotAreaSize();
    }

    checkForCtrl() {
        if (!this.ctrl) {
            return;
        }
        if (this.ctrl.fetchData) {
            const fetchData = this.ctrl.fetchData;
            if (fetchData.getItemIdsFromFilter) {
                const filter = this.contextState.filters.find( f => f.id == fetchData.filterId );
                fetchData.itemIds = filter?.itemIdsInFilter.state.itemIds;
            }
            if (fetchData.autoFetchOnFilterChange) {
                const filterItems = this.contextState.filters.find( f => f.id == fetchData.filterId )?.itemIdsInFilter;
                this.subscribe(filterItems, this.refreshItemIds);
            }
            this.refreshItemIds({itemIds:fetchData.itemIds, brushing:false});
        }
    }

    refreshItemIds(data) {
        if (data.brushing || this.removed) {
            return;
        }
        const ctrl = this.ctrl;
        const fetchData = ctrl.fetchData;
        const requested = fetchData.getItemIdsFromFilter ? data.itemIds : fetchData.itemIds;
        const needed = new Set(requested);
        const boxesToRemove = [];
        for (const box of this.boxState.boxes) {
            if (!needed.delete(box.itemId)) {
                boxesToRemove.push(box.boxId);
            }
        }
        if (!needed.size && !boxesToRemove.length) {
            return;
        }
        const boxesToAdd = [];
        for (const itemId of needed) {
            const url = fetchData.urlTemplate.replace( "${itemId}", itemId );
            const plotFetchData = {...fetchData};
            delete plotFetchData.urlTemplate;
            const plotLayout = {...ctrl.layout};
            if (plotLayout.title) {
                plotLayout.title = plotLayout.title.replace( "${itemId}", itemId );
            }
            plotFetchData.url = url;
            const plotOptions = {itemId, fetchData:plotFetchData, layout:plotLayout};
            const componentClass = getComponentFromType(ctrl.type);
            const plot = new componentClass(plotOptions);
            const box = new Box({x:0, y:0, width:ctrl.layout.width, height:ctrl.layout.height, component: plot });
            boxesToAdd.push(box);
        }
        this.boxEvents.boxes.update.state = { boxesToRemove, boxesToAdd };
    }

    handleScroll() {
        // no-op placeholder; kept for potential scroll-triggered renders
    }

}

export { PlotGroup };
