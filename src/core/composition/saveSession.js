// Collect the declarations needed to reopen a session.
//
// Each plot reports its own bindings. Record a shared constraint on its
// filter only when no saved plot carries it.

import { checkJson } from "../model/checkJson.js";
import { checkSession, filterSelections } from "./sessionSpec.js";

export function sessionSpec({ datasets, filters, dimensions, boards }) {
  const savedBoards = boards.map(board => board.toSpec());
  const covered = filterSelections(savedBoards);
  const session = {
    version: 1,
    datasets: datasets.map(dataset => dataset.toSpec()),
    filters: filters.map(filter => filter.toSpec(covered.get(filter.id))),
    dimensions,
    boards: savedBoards,
  };
  checkJson(session, "session");
  checkSession(session);
  return session;
}
