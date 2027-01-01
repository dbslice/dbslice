// Build the selection forms in the board's modal.
//
// PlotInteractionController adds groups to the board and sends selected
// items or new child boxes to the box that opened the form.

import { metadataFields } from "./metadataFields.js";
import { Box } from "../Box.js";
import { createBoxFromJson } from "../composition/createBoxFromJson.js";
import { createFilterPlot, metadataChoices } from "../../plot/filterPlots.js";
import { getComponentFromType } from "../../plot/getComponentFromType.js";

const PlotGroup = getComponentFromType("PlotGroup");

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

  clearModal(board = this.board) {
    const { modalContent } = board.ensureModal();
    modalContent?.selectAll("*").remove();
  }

  closeModal(board = this.board) {
    const { modal, modalContent } = board.ensureModal();
    modal?.style("display", "none");
    modalContent?.selectAll("*").remove();
  }

  openBoardPlotGroupSelector(board = this.board) {
    const { modal, modalContent } = board.ensureModal();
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
    const { modal, modalContent } = this.board.ensureModal();
    if (!modal || !modalContent) {
      return;
    }

    const datasets = plot.contextState?.datasets ?? [];
    const datasetId = plot.itemSelection?.datasetId ?? plot.filter?.datasetId;
    const dataset = datasets.find((entry) => entry.id === datasetId) ?? datasets[0];
    const allItemIds = dataset?.data?.map((row) => row.itemId) || [];
    const filterIds = (plot.contextState?.filters ?? [])
      .filter(filter => plot.boxServices.canSelectFilter?.(filter) ?? plot.canBindFilter(filter))
      .map(filter => filter.id);
    const currentItemIds = plot.itemSelection?.itemIds ?? plot.itemIds ?? [];

    this.clearModal(this.board);
    modalContent.append("h4").html("Select items");
    modalContent.append("hr");

    if (filterIds.length) {
      modalContent.append("h4").html("Filters:");
      const filtersContainer = modalContent.append("div").attr("class", "button-container");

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
      const label = checkboxContainer.append("div").attr("class", "checkbox").append("label");
      const checkbox = label
        .append("input")
        .datum(itemId)
        .attr("type", "checkbox")
        .attr("value", itemId);
      if (currentItemIds.includes(itemId)) {
        checkbox.attr("checked", true);
      }

      label.append("span").text(` ${itemId}`);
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
    const { modalContent } = this.board.ensureModal();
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
    const { modal, modalContent } = this.board.ensureModal();
    if (!modal || !modalContent) {
      return;
    }

    const { filters, datasets } = plot.contextState;
    const filterId = plot.layout?.filterId ?? plot.data?.filterId ?? latestFilterId(filters);
    const filter = filters.find(entry => entry.id === filterId);
    const dataset = datasets.find(entry => entry.id === filter?.datasetId);

    this.clearModal(this.board);
    appendCancelLink(modalContent, () => this.closeModal(this.board));
    modalContent.append("h4").text("Select plot type");
    if (!filter || !dataset) {
      modalContent.append("p").text("No filter available for this group.");
      modal.style("display", "block");
      return;
    }
    modalContent.append("hr");

    modalContent
      .append("div")
      .attr("class", "button-container")
      .selectAll(".button")
      .data(metadataChoices(dataset, filter))
      .enter()
      .append("button")
      .attr("class", "button")
      .text(entry => entry.name)
      .on("click", (event, entry) => {
        event.stopPropagation();
        this.openFilterPlotConfiguration(plot, entry, filterId);
      });

    modal.style("display", "block");
  }

  openFilterPlotConfiguration(plot, entry, filterId) {
    const { modal, modalContent } = this.board.ensureModal();
    if (!modal || !modalContent) {
      return;
    }

    const updateBoxes = plot.boxEvents?.boxes?.update;
    if (!updateBoxes) {
      return;
    }

    modalContent.select(".dropdown-container").remove();
    const form = modalContent.append("div").attr("class", "dropdown-container");
    const readProperties = metadataFields(form.node(), entry);

    form
      .append("button")
      .attr("class", "button")
      .text("Make plot")
      .on("click", () => {
        try {
          const component = createFilterPlot(entry, filterId, readProperties(), plot.contextServices);
          const box = new Box({ width: 250, height: 200, component });
          updateBoxes.state = { boxesToAdd: [box], boxesToRemove: [] };
        } catch (error) {
          form.selectAll('[role="alert"]').data([error.message]).join("p")
            .attr("role", "alert")
            .text(message => message);
          return;
        }
        modal.style("display", "none");
        modalContent.selectAll("*").remove();
      });
  }
}

export { PlotInteractionController };
