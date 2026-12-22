// Share data, filters and one WebGL renderer among a set of boards.
//
// Context registers boards and keeps the renderer alive when a board is removed.

import { Context as bbContext } from 'board-box';
import { Observable } from 'board-box';
import { Board } from './Board.js';
import { createBoxFromJson } from './composition/createBoxFromJson.js';
import * as d3 from 'd3v7';
import * as THREE from 'three';

class Context extends bbContext {
    constructor() {
        super();
        const canvas = d3.select("body").append("canvas");
        canvas
            .attr("id", "dbslice-canvas")
            .style("position", "absolute")
            .style("top", "0")
            .style("left", "0")
            .style("width", "100%")
            .style("height", "100%")
            .style("z-index", "1")
            .style("pointer-events", "none");
        const renderer = new THREE.WebGLRenderer({
            canvas: canvas.node(),
            alpha: true,
            logarithmicDepthBuffer: true,
            stencil: true,
            antialias: true
        });
        renderer.setScissorTest(true);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.resizeCanvas = () => {
            // Keep the percentage CSS size. Only Three.js converts it to device pixels.
            const { clientWidth, clientHeight } = renderer.domElement;
            const size = renderer.getSize(new THREE.Vector2());
            if (renderer.getPixelRatio() !== window.devicePixelRatio) {
                renderer.setPixelRatio(window.devicePixelRatio);
            } else if (size.width === clientWidth && size.height === clientHeight) {
                return;
            }
            renderer.setSize(clientWidth, clientHeight, false);
            for (const board of this.boards) {
                board.sharedState.services.scheduler.markDirty();
            }
        };
        this.resizeCanvas();
        this.metaData = {datasets:[], filters:[]};
        const requestCreateFilter = new Observable({flag: false, state: {}});
        requestCreateFilter.subscribe( this.createNewFilter.bind(this) );
        const requestCreateDerivedDataStore = new Observable({flag: false, state: {}});
        requestCreateDerivedDataStore.subscribe( this.createDerivedDataStore.bind(this) );
        const requestSaveToDerivedData = new Observable({flag: false, state: {}});
        requestSaveToDerivedData.subscribe( this.saveToDerivedData.bind(this) );
        const requestCreateDimension = new Observable({flag: false, state: {}});
        requestCreateDimension.subscribe( this.createDimension.bind(this) );
        const requestSetDimension = new Observable({flag: false, state: {}});
        requestSetDimension.subscribe( this.setDimension.bind(this) );

        this.sharedState = {
            state: {
                datasets: this.metaData.datasets,
                filters: this.metaData.filters,
                derivedData: [],
                dimensions: [],
                showFilters: false,
            },
            services: {
                renderer
            },
            events: {
                filters: {
                    create: requestCreateFilter
                },
                derivedData: {
                    createStore: requestCreateDerivedDataStore,
                    save: requestSaveToDerivedData
                },
                dimensions: {
                    create: requestCreateDimension,
                    set: requestSetDimension
                }
            }
        };
        this.maxDataset = 0;
        this.maxFilter = 0;
    }

    addBoard(board) {
        if (board.removed) {
            throw new Error("A removed board cannot be registered again.");
        }
        const id = super.addBoard(board);
        if (this.boards.length === 1) {
            window.addEventListener("resize", this.resizeCanvas);
            this.resizeCanvas();
        }
        board._unregister = (mounted) => {
            const index = this.boards.indexOf(board);
            if (index < 0) {
                return;
            }
            this.boards.splice(index, 1);
            if (!this.boards.length) {
                window.removeEventListener("resize", this.resizeCanvas);
            }
            if (!mounted) {
                return;
            }

            // The renderer may still be clipped to the last plot that drew.
            const renderer = this.sharedState.services.renderer;
            const clipped = renderer.getScissorTest();
            renderer.setScissorTest(false);
            renderer.clear();
            renderer.setScissorTest(clipped);
            for (const sibling of this.boards) {
                sibling.sharedState.services.scheduler.markDirty();
            }
        };
        return id;
    }

    removeBoard(boardOrId) {
        const board = this.boards.find((entry) => entry === boardOrId || entry.id === boardOrId);
        if (!board) {
            return false;
        }
        board.remove();
        return true;
    }

    addDataset(dataset) {
        const id = `dataset-${this.maxDataset}`;
        this.maxDataset++;
        dataset.id = id;
        this.metaData.datasets.push(dataset);   
    }

    addFilter(filter) {
        const id = `filter-${this.maxFilter}`;
        this.maxFilter++;
        filter.id = id;
        this.metaData.filters.push(filter);
    }

    createNewFilter(data) {
        const datasetId = data.datasetId;
        const datasets = this.sharedState.state.datasets;
        const targetDataset = datasets.find(dataset => dataset.id === datasetId);
        if (!targetDataset) return;
        const newFilter = targetDataset.createFilter();
        this.addFilter(newFilter);
    }

    createDerivedDataStore(data) {
        const derivedData = {name:data.name, data:[], newData: new Observable({flag: true, state:false})};
        this.sharedState.state.derivedData.push(derivedData);
    }

    saveToDerivedData(data) {
        let derivedData = this.sharedState.state.derivedData.find( d => d.name === data.name );
        if (!derivedData) {
            this.createDerivedDataStore({name:data.name});
            derivedData = this.sharedState.state.derivedData.find( d => d.name === data.name );
        }
        const itemId = data.itemId;
        const targetStore = derivedData.data.find( d => d.itemId === itemId );
        if (targetStore) {
            targetStore.data = data.data;
            targetStore.newData = true;
        } else {
            derivedData.data.push({itemId, data:data.data, newData:true});
        }
        derivedData.newData.state = true;
    }

    createDimension(data) {
        let dimension = this.sharedState.state.dimensions.find( d => d.name === data.name );
        if (!dimension) {
            dimension = new Observable({name:data.name, state:{value:data.value, brushing:false}, flag:false});
            this.sharedState.state.dimensions.push(dimension);
        } else {
            if (data.value !== null && data.value !== undefined) {
                dimension.state = {value: data.value, brushing: false};
            }
        }
    }

    setDimension(data) {
        let dimension = this.sharedState.state.dimensions.find( d => d.name === data.name );
        if (dimension) {
            dimension.state = data.dimensionState;
        }
    }

    addBoardFromJson(boardJson) {
        const addBoxesToBox = (parentBox, boxesJson) => {
            boxesJson.forEach( boxJson => {
                const box = createBoxFromJson(boxJson);
                parentBox.addBox(box);
                if (boxJson.boxes.length > 0) {
                    addBoxesToBox(box, boxJson.boxes);
                }
            });
        }

        const board = new Board(boardJson.position);
        board.showPlotGroupModalOnStart = false;
        this.addBoard(board);

        boardJson.boxes.forEach( boxJson => {
            const box = createBoxFromJson(boxJson);
            board.addBox(box);
            if (boxJson.boxes.length > 0) {
                addBoxesToBox(box, boxJson.boxes);
            }
        });
        return board;

    }
   
}

export { Context };
