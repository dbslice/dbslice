// Choose a dataset, a result and a compatible plot on an editable board.
//
// openAddPlotDialog reads the current catalogue without resolving any files.
// Only submission sends the declaration and any new filters or controls to Context.

import { sourceData, sourceDimensionRange } from "../model/Source.js";
import { filterPlotSpec, metadataChoices } from "../../plot/filterPlots.js";
import { sourcePlots } from "../../plot/getComponentFromType.js";
import { metadataFields } from "./metadataFields.js";
import { dimensionFields } from "./dimensionFields.js";

function option(menu, value, title = value) {
  const item = menu.ownerDocument.createElement("option");
  item.value = value;
  item.textContent = title;
  menu.append(item);
}

function newFilterId(dataset, filters) {
  const base = dataset.id + "-cases";
  let id = base;
  let suffix = 2;
  while (filters.some(filter => filter.id === id)) {
    id = base + "-" + suffix++;
  }
  return id;
}

function describeSource(source) {
  if (!source) {
    return "Profiles in memory";
  }
  const parts = [source.type];
  if (source.url) {
    parts.push("Single file");
  } else if (source.urlTemplate) {
    parts.push("One file per case");
  } else {
    parts.push(source.data ? "In memory" : "Derived");
  }
  for (const [name, axis] of Object.entries(source.dimensions ?? {})) {
    const { min, max, step } = sourceDimensionRange(axis);
    parts.push(`${name} ${min}–${max} (step ${step})`);
  }
  return parts.join(" · ");
}

function sourcePlotSpec(definition, source, filterId, dimensions) {
  const { type, templateSchema } = definition;
  const data = sourceData(source, dimensions?.bindings);
  const title = source?.title ?? source?.id ?? definition.title;
  const icons = source?.url ? ["remove"] : ["pin", "remove"];
  const layout = { title, icons };
  if (source?.url) {
    return { type, data, layout };
  }
  if (templateSchema) {
    const group = {
      type: "PlotGroup",
      data: { filterId },
      layout,
      ctrl: { type, data, layout: { title: "${itemId}" } },
    };
    const sliders = dimensions?.sliders;
    if (sliders?.length) {
      // Controls persist in the group even when the case selection is empty.
      group.plots = [{
        type: "DimensionSliders",
        position: { width: 224, height: 32 + 26 * sliders.length },
        data: { sliders },
      }];
      group.ctrl.position = { width: 166, height: 202 };
      group.ctrl.layout.margin = { top: 4, right: 0, bottom: 0, left: 0 };
    }
    return group;
  }
  return { type, data: { filterId, ...data }, layout };
}

export function openAddPlotDialog(board, host) {
  const { state, services } = board.sharedStateByAncestorId.context;
  const { datasets, filters } = state;
  const dialog = board.ownerDocument.createElement("dialog");
  dialog.className = "dbslice-add-plot";
  dialog.setAttribute("aria-label", "Add plot");
  dialog.innerHTML = `
    <form>
      <h2>Add plot</h2>
      <div class="options">
        <label>Dataset<select name="dataset"></select></label>
        <label>Data<select name="result"></select></label>
        <p class="description"></p>
        <label>Filter<select name="filter"></select></label>
        <p class="selection"></p>
        <label>Plot<select name="plot"></select></label>
        <div class="fields"></div>
        <label class="brush-updates">Brush updates
          <select name="brushing">
            <option value="">Automatic</option>
            <option value="live">During drag</option>
            <option value="release">On release</option>
          </select>
        </label>
        <details><summary>Plot declaration</summary><pre></pre></details>
        <p role="alert"></p>
      </div>
      <footer>
        <button type="button">Cancel</button>
        <button type="submit">Add plot</button>
      </footer>
    </form>`;
  const form = dialog.querySelector("form");
  const { dataset, result, filter, plot, brushing } = form.elements;
  const options = form.querySelector(".options");
  const description = form.querySelector(".description");
  const selection = form.querySelector(".selection");
  const fields = form.querySelector(".fields");
  const details = form.querySelector("details");
  const problem = form.querySelector('[role="alert"]');
  const submit = form.querySelector('[type="submit"]');
  const lifetime = new AbortController();
  let table;
  let source;
  let matches;
  let choices;
  let readProperties;
  let readDimensions;
  let declaration;

  function chooseDataset() {
    table = datasets[dataset.selectedIndex];
    matches = filters.filter(entry => entry.datasetId === table.id);
    filter.replaceChildren();
    for (const entry of matches) {
      option(filter, entry.id);
    }
    if (!matches.length) {
      const id = newFilterId(table, filters);
      option(filter, id, `Create “${id}”`);
    }

    result.replaceChildren();
    option(result, "metadata", "Metadata");
    if (table.series?.length) {
      option(result, "series", "Profiles");
    }
    // Source IDs can themselves be "metadata" or "series".
    for (const entry of table.sources) {
      option(result, "source:" + entry.id, entry.title ?? entry.id);
    }
    chooseResult();
  }

  function chooseResult() {
    const metadata = result.value === "metadata";
    source = table.sources.find(entry => "source:" + entry.id === result.value);
    const current = matches[filter.selectedIndex];
    const total = table.data?.length ?? 0;
    filter.parentElement.hidden = !!source?.url;
    selection.hidden = !!source?.url;
    showCount();

    if (!total) {
      description.textContent = "This dataset has no loaded cases.";
      choices = [];
    } else if (metadata) {
      const numeric = table.continuousProperties.length;
      const categories = table.categoricalProperties.length;
      description.textContent = `${numeric} continuous · ${categories} categorical`;
      choices = metadataChoices(table, current);
    } else if ((source?.url || source?.urlTemplate) && !board.sessionAssets.read) {
      description.textContent = "The host has not provided a file reader.";
      choices = [];
    } else {
      description.textContent = describeSource(source);
      choices = sourcePlots(source, table).map(definition => ({ definition }));
    }

    plot.replaceChildren();
    for (const { definition } of choices) {
      option(plot, definition.type, definition.title);
    }
    plot.disabled = !choices.length;
    if (!choices.length) {
      option(plot, "", "No compatible plot");
    }
    choosePlot();
  }

  function showCount() {
    const total = table.data?.length ?? 0;
    const current = matches[filter.selectedIndex];
    const count = current?.itemIdsInFilter.state.itemIds.length ?? total;
    selection.textContent = `${count} of ${total} cases`;
  }

  function choosePlot() {
    const choice = choices[plot.selectedIndex];
    brushing.parentElement.hidden = !choice || !!source?.url;
    brushing.value = "";
    fields.replaceChildren();
    readProperties = choice?.fields ? metadataFields(fields, choice) : null;
    readDimensions = choice && Object.keys(source?.dimensions ?? {}).length
      ? dimensionFields(fields, source.dimensions, state.dimensions)
      : null;
    for (const input of fields.querySelectorAll('input[type="checkbox"]:enabled')) {
      input.checked = true;
    }
    updateDeclaration();
  }

  function updateDeclaration() {
    const choice = choices[plot.selectedIndex];
    problem.textContent = "";
    details.hidden = !choice;
    submit.disabled = !choice;
    if (!choice) {
      declaration = null;
      details.querySelector("pre").textContent = "";
      return;
    }
    const properties = readProperties?.();
    const missing = choice.fields?.find(field =>
      field.required && field.array && !properties[field.name].length
    );
    const dimensions = readDimensions?.();
    if (missing || dimensions?.error) {
      problem.textContent = dimensions?.error ?? `Choose at least one property for ${missing.label}.`;
      details.hidden = true;
      submit.disabled = true;
      declaration = null;
      return;
    }
    const selected = readProperties
      ? filterPlotSpec(choice, filter.value, properties)
      : sourcePlotSpec(choice.definition, source, filter.value, dimensions);
    if (brushing.value) {
      selected.layout.updateDuringBrushing = brushing.value === "live";
    }
    declaration = { type: "Board", id: board.specId, plots: [selected] };
    if (selected.data.filterId && !matches.length) {
      declaration.filters = [{ id: filter.value, datasetId: table.id }];
    }
    if (dimensions?.additions.length) {
      declaration.dimensions = dimensions.additions;
    }
    const preview = declaration.filters || declaration.dimensions ? declaration : selected;
    details.querySelector("pre").textContent = JSON.stringify(preview, null, 2);
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (!declaration || submit.disabled) {
      return;
    }
    submit.disabled = true;
    options.inert = true;
    try {
      await services.addSelectedPlot(board, declaration, lifetime.signal);
      dialog.close();
    } catch (error) {
      if (!dialog.open) {
        return;
      }
      options.inert = false;
      problem.textContent = error.message;
      problem.scrollIntoView({ block: "nearest" });
      submit.disabled = false;
    }
  };

  dataset.onchange = chooseDataset;
  result.onchange = chooseResult;
  filter.onchange = () => {
    showCount();
    updateDeclaration();
  };
  plot.onchange = choosePlot;
  brushing.onchange = updateDeclaration;
  fields.onchange = updateDeclaration;
  fields.oninput = event => {
    if (event.target.matches('input[type="text"], input[type="number"]')) {
      updateDeclaration();
    }
  };
  form.querySelector('[type="button"]').onclick = () => {
    lifetime.abort();
    dialog.close();
  };
  dialog.oncancel = () => lifetime.abort();
  dialog.onclose = () => {
    lifetime.abort();
    dialog.remove();
  };
  // Keep form gestures out of the underlying board's pan and zoom handlers.
  for (const name of ["click", "mousedown", "wheel", "dblclick", "touchstart"]) {
    dialog.addEventListener(name, event => event.stopPropagation());
  }
  for (const entry of datasets) {
    option(dataset, entry.id);
  }
  if (datasets.length) {
    chooseDataset();
  } else {
    options.textContent = "Register a dataset to add a plot.";
    submit.disabled = true;
  }
  host.append(dialog);
  dialog.showModal();
  return dialog;
}
