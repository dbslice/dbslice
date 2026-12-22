// Connect an event in shared state to the method that handles its payload.
//
// createCommand gives each owner its own Observable and binds the handler once.

import { Observable } from "board-box";

export function createCommand(owner, handler, initialState = {}) {
  const command = new Observable({ flag: false, state: initialState });
  command.subscribe(handler.bind(owner));
  return command;
}
