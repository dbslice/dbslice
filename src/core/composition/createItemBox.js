// Instantiate a single controlled child from a PlotGroup template.
//
// createItemBox resolves its URL and title. Membership stays with the parent group.

import { Box } from "../Box.js";
import { getComponentFromType } from "../../plot/getComponentFromType.js";

export function createItemBox(ctrl, itemId, highlightFilterId) {
  // Each child requests one file. The group alone follows changes to the item list.
  const fetchData = { ...ctrl.fetchData };
  fetchData.url = fetchData.urlTemplate.replace("${itemId}", itemId);
  delete fetchData.urlTemplate;
  delete fetchData.itemIds;
  delete fetchData.getItemIdsFromFilter;
  delete fetchData.autoFetchOnFilterChange;

  const layout = { ...ctrl.layout };
  if (highlightFilterId != null) {
    layout.filterId = highlightFilterId;
  }
  if (layout.title) {
    layout.title = layout.title.replace("${itemId}", itemId);
  }

  const ComponentClass = getComponentFromType(ctrl.type);
  const component = new ComponentClass({ itemId, fetchData, layout });

  // The group's saved controller will create this viewer again on load.
  return new Box({
    x: 0,
    y: 0,
    width: layout.width,
    height: layout.height,
    component,
    persist: false,
  });
}
