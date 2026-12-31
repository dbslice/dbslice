// Collect the declarations needed to reopen a session.
//
// Each plot reports its own bindings. Record a shared constraint on its
// filter only when no saved plot carries it.

import { getPlotDefinition } from "../../plot/getComponentFromType.js";
import { checkJson } from "../model/checkJson.js";
import { checkSession } from "./sessionSpec.js";

function filterSpecs(filters, boards) {
  const covered = new Map();
  function visit(plot) {
    const selection = getPlotDefinition(plot.type)?.filterSelection?.(plot);
    const filterId = plot.data?.filterId;
    if (filterId && selection) {
      if (!covered.has(filterId)) {
        covered.set(filterId, []);
      }
      covered.get(filterId).push(selection);
    }
    plot.plots?.forEach(visit);
  }
  for (const board of boards) {
    board.plots.forEach(visit);
  }
  return filters.map(filter => filter.toSpec(covered.get(filter.id)));
}

export function sessionSpec({ datasets, filters, dimensions, boards }) {
  const savedBoards = boards.map(board => board.toSpec());
  const session = {
    version: 1,
    datasets: datasets.map(dataset => dataset.toSpec()),
    filters: filterSpecs(filters, savedBoards),
    dimensions,
    boards: savedBoards,
  };
  checkJson(session, "session");
  checkSession(session);
  return session;
}
