// Save public declarations, preserving the original data references.
//
// boardSpec writes one board for a Context that already owns its resources.
// sessionSpec collects all the declarations needed to reopen the session.

import { filterSpecs, saveSelection } from "./sessionSelections.js";
import { readSessionSpec } from "./sessionSpec.js";

function positionChanged({ initialPosition, untransformed }) {
  // Undoing board zoom can introduce a fractional pixel of rounding error.
  return !initialPosition || Object.keys(untransformed).some(key =>
    Math.abs(untransformed[key] - initialPosition[key]) > 1e-6
  );
}

function plots(parent, embedded) {
  let boxes = parent.boxes;
  if (parent.autoLayout) {
    const children = new Map(boxes.map(box => [box.id, box]));
    boxes = parent.boxInsertOrder.map(id => children.get(id));
  }
  boxes = boxes.filter(box => box.persist !== false);
  // Once a plot moves, keep its neighbours in place on reopening. Saving only
  // the moved plot would reflow its neighbours below it.
  const positioned = !embedded && !parent.autoLayout && boxes.some(positionChanged);
  return boxes.map(box => {
    const plot = plotSpec(box, embedded);
    if (positioned) {
      plot.position = { ...box.untransformed };
    }
    return plot;
  });
}

function addedPlot(component) {
  // Plots added through the dashboard menus have no original declaration.
  if (!component || component.fetchData || component.ctrl) {
    throw new TypeError("Use the trusted board format to save custom boxes and fetchData.");
  }
  const { title, icons, filterId } = component.layout;
  const layout = { icons };
  if (title !== undefined) {
    layout.title = title;
  }
  if (filterId !== undefined) {
    layout.filterId = filterId;
  }
  return { type: component.componentType, data: component.data, layout };
}

function plotSpec(box, embedded) {
  const component = box.component;
  const plot = structuredClone(box.spec ?? addedPlot(component));
  const filter = component.filter ?? box.specFilter;
  if (component.layout.title !== undefined && component.layout.title !== plot.layout?.title) {
    plot.layout = { ...plot.layout, title: component.layout.title };
  }

  if (plot.type === "PlotGroup") {
    const children = plots(box, embedded);
    if (plot.plots || children.length) {
      plot.plots = children;
    }
    if (component.itemSelection?.selectionChanged) {
      plot.data = component.filter ? { filterId: component.filter.id } :
        { itemIds: component.itemSelection.itemIds.slice() };
    }
  } else if (filter) {
    if (filter.id !== undefined) {
      delete plot.data.items;
      plot.data.filterId = filter.id;
    }
    saveSelection(filter, plot);
  }

  return plot;
}

export function boardSpec(board) {
  if (board.specId === undefined) {
    throw new TypeError("Use toJson() for boards created without a session declaration.");
  }
  const spec = { id: board.specId, plots: plots(board, board.embedded) };
  if (board.specPosition) {
    spec.position = { ...board.specPosition };
  }
  if (board.specLayout) {
    spec.layout = { ...board.specLayout };
  }
  return spec;
}

function datasetSpec(dataset) {
  if (dataset.spec) {
    return dataset.spec;
  }
  const { id, data, series, categoricalProperties, continuousProperties } = dataset;
  const spec = { id, items: data, categoricalProperties, continuousProperties };
  if (series) {
    spec.series = series;
  }
  return spec;
}

export function sessionSpec(context) {
  const { datasets, filters, dimensions } = context.sharedState.state;
  const boards = context.boards.map(boardSpec);
  return readSessionSpec({
    version: 1,
    datasets: datasets.map(datasetSpec),
    filters: filterSpecs(filters, boards),
    dimensions: dimensions.filter(entry => Number.isFinite(entry.state.value))
      .map(({ name, state }) => ({ name, value: state.value })),
    boards,
  });
}
