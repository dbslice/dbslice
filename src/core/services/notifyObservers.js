// Isolate listeners for a published selection or redraw. Commands that
// change the model still use Observable's ordinary error propagation.

export function runTask(description, callback) {
  const report = error => console.error(description, error);
  try {
    const result = callback();
    if (result?.then) {
      Promise.resolve(result).catch(report);
    }
  } catch (error) {
    report(error);
  }
}

export function notifyObservers(channel, value, description) {
  // Preserve board-box's synchronous delivery and argument-free flag pulses.
  channel._state = value;
  const pulse = channel.flag && value;
  const args = pulse ? [] : [value];
  const observers = channel.observers;
  observers.forEach(entry => {
    // A listener may have synchronously published a newer selection.
    if (channel.state !== value) {
      return;
    }
    // A draw can reorder this list in place. Unsubscribing replaces the list.
    if (observers !== channel.observers && !channel.observers.includes(entry)) {
      return;
    }
    const source = entry.data?.boxId ?? `observer ${entry.id}`;
    runTask(`${description} failed for ${source}`, () => entry.observer(...args));
  });
  if (pulse && channel.state === value) {
    channel._state = false;
  }
}
