// Display the same property choices for a board plot and a child of a group.
//
// metadataFields returns a reader for the current values. Only the designated
// fields enter the plot declaration, even when the form has other controls.

export function metadataFields(parent, entry) {
  const document = parent.ownerDocument;
  const selects = [];
  const lists = new Map();
  for (const { name, label, options, required, array } of entry.fields) {
    if (array) {
      const group = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = label;
      group.append(legend);
      for (const property of options) {
        const row = document.createElement("label");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.name = name;
        input.value = property;
        row.append(input, " " + property);
        group.append(row);
      }
      lists.set(name, group.querySelectorAll("input"));
      parent.append(group);
      continue;
    }

    const row = document.createElement("label");
    row.textContent = label;
    const select = document.createElement("select");
    select.name = name;
    select.required = required;
    if (!required) {
      const none = document.createElement("option");
      none.textContent = "None";
      none.value = "";
      select.append(none);
    }
    for (const property of options) {
      const option = document.createElement("option");
      option.textContent = property;
      option.value = property;
      select.append(option);
    }
    // Default successive axes to different columns when possible.
    if (required && options.length > selects.length) {
      select.selectedIndex = selects.length;
    }
    selects.push(select);
    row.append(select);
    parent.append(row);
  }

  function excludeSelected() {
    const selected = new Set(selects.map(select => select.value));
    for (const list of lists.values()) {
      for (const input of list) {
        input.disabled = selected.has(input.value);
        if (input.disabled) {
          input.checked = false;
        }
      }
    }
  }
  if (entry.definition.distinctFields) {
    for (const select of selects) {
      select.onchange = excludeSelected;
    }
    excludeSelected();
  }

  return function readProperties() {
    const properties = {};
    for (const select of selects) {
      if (select.value) {
        properties[select.name] = select.value;
      }
    }
    for (const [name, list] of lists) {
      properties[name] = Array.from(list).filter(input => input.checked).map(input => input.value);
    }
    return properties;
  };
}
