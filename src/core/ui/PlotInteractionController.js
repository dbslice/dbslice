// Build the selection forms in the board's modal.
//
// PlotInteractionController adds plot groups to the board and sends item selections
// and filter plot settings to the box that opened the form.

import * as d3 from "d3v7";
import { Box } from "../Box.js";
import { createBoxFromJson } from "../composition/createBoxFromJson.js";
import {
  getFilterPlotDefinition,
  getFilterPlotTypes,
} from "../composition/filterPlotRegistry.js";
import { PlotGroup } from "../../plot/PlotGroup.js";

function appendCancelLink(modalContent, onCancel) {
  modalContent
    .append("a")
    .attr("class", "cancel")
    .style("text-decoration", "none")
    .style("position", "absolute")
    .style("top", "0")
    .style("right", "10px")
    .style("cursor", "pointer")
    .html("cancel")
    .on("click", onCancel);
}

function latestFilterId(filters) {
  return filters?.length ? filters[filters.length - 1].id : null;
}

class PlotInteractionController {
  constructor(board) {
    this.board = board;
  }

  getModalSelections(board = this.board) {
    return this.getModalSelectionsByBoardId(board?.id);
  }

  getModalSelectionsByPlot(plot) {
    return this.getModalSelectionsByBoardId(plot?.boardId);
  }

  getModalSelectionsByBoardId(boardId) {
    if (!boardId) {
      return { modal: null, modalContent: null };
    }

    const doc = this.board.ownerDocument;
    return {
      modal: d3.select(doc.getElementById(`${boardId}-modal`)),
      modalContent: d3.select(doc.getElementById(`${boardId}-modal-content`)),
    };
  }

  clearModal(board = this.board) {
    const { modalContent } = this.getModalSelections(board);
    modalContent?.selectAll("*").remove();
  }

  closeModal(board = this.board) {
    const { modal, modalContent } = this.getModalSelections(board);
    modal?.style("display", "none");
    modalContent?.selectAll("*").remove();
  }

  openBoardPlotGroupSelector(board = this.board) {
    const { modal, modalContent } = this.getModalSelections(board);
    if (!modal || !modalContent) {
      return;
    }

    board.clearWebGLRenderer();
    this.clearModal(board);

    appendCancelLink(modalContent, () => this.closeModal(board));
    modalContent.append("h4").html("Add plot container");
    modalContent.append("hr");

    const buttonContainer = modalContent.append("div").attr("class", "button-container");

    const detailedButton = buttonContainer
      .append("button")
      .attr("class", "button")
      .html("Detail")
      .on("click", () => {
        this.createDetailedPlotGroup(board);
        this.closeModal(board);
      });
    if (board.detailedContainer) {
      detailedButton.attr("disabled", true);
    }

    const filterButton = buttonContainer
      .append("button")
      .attr("class", "button")
      .html("Filters")
      .on("click", () => {
        this.createFilterPlotGroup(board);
        this.closeModal(board);
      });
    if (board.filterContainer) {
      filterButton.attr("disabled", true);
    }

    modal.style("display", "block");
  }

  createDetailedPlotGroup(board = this.board) {
    board.detailedContainer = true;
    const contextState = board.sharedStateByAncestorId?.context?.state;
    const dataset = contextState?.datasets?.[0];
    if (!dataset) {
      return;
    }

    const detailBoxes = dataset.availablePlots.map((plotJson) => createBoxFromJson(plotJson));
    const plotGroupBox = new Box({
      x: 200,
      y: 100,
      width: 800,
      height: 500,
      margin: 0,
      autoLayout: true,
      component: new PlotGroup({
        layout: { title: "Detail plots", icons: ["filter"] },
      }),
    });

    // The board assigns the group's ID before its child boxes can be added.
    board.sharedState.events.boxes.update.state = {
      boxesToAdd: [plotGroupBox],
      boxesToRemove: [],
    };

    const parentBox = board.boxes.find((box) => box.id === plotGroupBox.id);
    const updateChildren = parentBox?.sharedState?.events?.boxes?.update;
    if (updateChildren) {
      updateChildren.state = {
        boxesToAdd: detailBoxes,
        boxesToRemove: [],
      };
    }
  }

  createFilterPlotGroup(board = this.board) {
    board.filterContainer = true;
    const contextState = board.sharedStateByAncestorId?.context?.state;
    if (contextState) {
      contextState.showFilters = true;
    }

    const datasetId = contextState?.datasets?.[0]?.id;
    const filterId = latestFilterId(contextState?.filters);
    if (!datasetId || !filterId) {
      return;
    }

    const plotGroupBox = new Box({
      x: 200,
      y: 100,
      width: 500,
      height: 500,
      margin: 0,
      autoLayout: true,
      component: new PlotGroup({
        layout: {
          title: "Filter plots",
          filterPlots: true,
          datasetId,
          filterId,
          icons: ["add"],
        },
      }),
    });

    board.sharedState.events.boxes.update.state = {
      boxesToAdd: [plotGroupBox],
      boxesToRemove: [],
    };
  }

  openItemSelector(plot) {
    const { modal, modalContent } = this.getModalSelectionsByPlot(plot);
    if (!modal || !modalContent) {
      return;
    }

    const datasets = plot.contextState?.datasets ?? [];
    const datasetId = plot.itemSelection?.datasetId;
    const dataset = datasets.find((entry) => entry.id === datasetId) ?? datasets[0];
    const allItemIds = dataset?.data?.map((row) => row.itemId) || [];
    const showFilters = plot.contextState?.showFilters;
    const currentItemIds = plot.itemSelection?.itemIds ?? plot.itemIds ?? [];

    this.clearModal(this.board);
    modalContent.append("h4").html("Select items");
    modalContent.append("hr");

    if (showFilters) {
      modalContent.append("h4").html("Filters:");
      const filtersContainer = modalContent.append("div").attr("class", "button-container");
      const filterIds = (plot.contextState?.filters || []).map((filter) => filter.id);

      // Choosing a filter applies it immediately. The Apply button submits explicit IDs.
      filtersContainer
        .append("div")
        .selectAll(".button")
        .data(filterIds)
        .enter()
        .append("button")
        .attr("class", "button")
        .text((filterId) => filterId)
        .on("click", (event, filterId) => {
          this.applyFilterSelection(plot, filterId);
          this.closeModal(this.board);
        });
      modalContent.append("hr");
    }

    modalContent.append("h4").html("Items:");
    const checkboxContainer = modalContent.append("div").attr("class", "checkbox-container");
    allItemIds.forEach((itemId) => {
      const row = checkboxContainer.append("div").attr("class", "checkbox");
      const checkbox = row
        .append("input")
        .datum(itemId)
        .attr("type", "checkbox")
        .attr("id", `checkbox-${itemId}`)
        .attr("value", itemId);
      if (currentItemIds.includes(itemId)) {
        checkbox.attr("checked", true);
      }

      row.append("label")
        .attr("for", `checkbox-${itemId}`)
        .text(` ${itemId}`);
    });

    modalContent
      .append("div")
      .attr("class", "button-container")
      .append("button")
      .attr("class", "button")
      .html("Apply")
      .on("click", () => this.applySelectedItems(plot));

    modal.node().scrollTop = 0;
    modalContent.node().scrollTop = 0;
    modal.style("display", "block");
  }

  applySelectedItems(plot) {
    const { modalContent } = this.getModalSelectionsByPlot(plot);
    if (!modalContent) {
      return;
    }

    // D3 retains the original ID type and returns checked items in dataset order.
    const itemIds = modalContent.selectAll("input:checked").data();
    plot.itemIds = itemIds;

    const fetchByItems = plot.boxEvents?.data?.fetchByItemIds;
    if (fetchByItems) {
      fetchByItems.state = { itemIds };
    }

    this.closeModal(this.board);
  }

  applyFilterSelection(plot, filterId) {
    const fetchByFilter = plot.boxEvents?.data?.fetchByFilter;
    if (fetchByFilter) {
      fetchByFilter.state = { filterId };
    }
  }

  openFilterPlotSelector(plot) {
    const { modal, modalContent } = this.getModalSelectionsByPlot(plot);
    if (!modal || !modalContent) {
      return;
    }

    this.clearModal(this.board);
    appendCancelLink(modalContent, () => this.closeModal(this.board));
    modalContent.append("h4").html("Select plot type");
    modalContent.append("hr");

    modalContent
      .append("div")
      .attr("class", "button-container")
      .selectAll(".button")
      .data(getFilterPlotTypes())
      .enter()
      .append("button")
      .attr("class", "button")
      .text((plotType) => plotType)
      .on("click", (event, plotType) => {
        event.stopPropagation();
        this.openFilterPlotConfiguration(plot, plotType);
      });

    modal.style("display", "block");
  }

  openFilterPlotConfiguration(plot, plotType) {
    const { modal, modalContent } = this.getModalSelectionsByPlot(plot);
    if (!modal || !modalContent) {
      return;
    }

    const requestAddFilterPlot = plot.boxEvents?.plots?.addFilterPlot;
    if (!requestAddFilterPlot) {
      return;
    }

    const filterId =
      plot.layout?.filterId ??
      plot.data?.filterId ??
      latestFilterId(plot.contextState?.filters);
    if (!filterId) {
      return;
    }

    const filter = (plot.contextState?.filters || []).find((entry) => entry.id === filterId);
    if (!filter) {
      return;
    }

    const definition = getFilterPlotDefinition(plotType);
    if (!definition) {
      return;
    }

    // Sort copies for display. The filter uses its original property order to index dimensions.
    const propertyOptions = {
      continuous: [...(filter.continuousProperties || [])].sort(),
      categorical: [...(filter.categoricalProperties || [])].sort(),
    };

    const singleFields = definition.dataNeeded.filter((field) => !field.array);
    const multipleFields = definition.dataNeeded.filter((field) => field.array);

    modalContent.on("click", (event) => event.stopPropagation());
    modalContent.append("hr");
    modalContent.select(".dropdown-container").remove();

    const form = modalContent.append("div").attr("class", "dropdown-container");
    const dropdowns = form
      .selectAll(".dropdown")
      .data(singleFields)
      .enter()
      .append("div");

    dropdowns.append("label").text((field) => field.name);
    const selects = dropdowns
      .append("select")
      .on("click", (event) => event.stopPropagation())
      .on("change input drag", (event) => event.stopPropagation());
    selects.selectAll("option")
      .data((field) => propertyOptions[field.type] || [])
      .enter()
      .append("option")
      .text((property) => property);

    // Property names can contain spaces and punctuation. Keep the controls scoped
    // to their field and use the original names only as values and visible text.
    const checkboxGroups = form.selectAll(".checkbox-group")
      .data(multipleFields)
      .join("div")
      .attr("class", "checkbox-group");
    checkboxGroups.append("p").text((field) => field.name);

    const labels = checkboxGroups.selectAll(".checkbox")
      .data((field) => propertyOptions[field.type] || [])
      .join("div")
      .attr("class", "checkbox")
      .append("label");
    labels.append("input")
      .attr("type", "checkbox")
      .attr("value", (property) => property);
    labels.append("span").text((property) => ` ${property}`);

    form
      .append("button")
      .attr("class", "button")
      .text("Make plot")
      .on("click", () => {
        const dataProperties = {};
        dropdowns.each(function (field, index) {
          const selectedValue = d3.select(this).select("select").property("value");
          dataProperties[singleFields[index].name] = selectedValue;
        });

        checkboxGroups.each(function (field) {
          const checked = d3.select(this).selectAll("input:checked");
          dataProperties[field.name] = checked.nodes().map((input) => input.value);
        });

        requestAddFilterPlot.state = { plotType, filterId, dataProperties };
        modal.style("display", "none");
        modalContent.selectAll("*").remove();
      });
  }
}

export { PlotInteractionController };
