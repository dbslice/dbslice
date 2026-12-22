// Attach source metadata to a line of samples.
//
// createSeriesEntry uses the response index throughout. One response may produce
// no lines or several timesteps, so the output position cannot identify the item.

export function createSeriesEntry(line, index, itemsOnPlot, config, stepKey) {
  const itemId = itemsOnPlot[index] ?? index;
  let label;
  if (stepKey === undefined) {
    label = config.itemLabels?.[index] ?? itemId;
  } else {
    label = config.itemLabels?.[index]
      ? `${config.itemLabels[index]} | iStep=${stepKey}`
      : `iStep=${stepKey}`;
  }

  const cKey = config.cPropertyValues?.[index];
  const entry = { label, data: line, itemId };
  if (cKey !== undefined) {
    entry.cKey = cKey;
  }
  return entry;
}
