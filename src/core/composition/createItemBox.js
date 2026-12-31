// Instantiate a single controlled child from a PlotGroup template.
//
// createItemBox resolves its URL and title. Membership stays with the parent group.

import { Box } from "../Box.js";
import { getComponentFromType } from "../../plot/getComponentFromType.js";

export function createItemBox(ctrl, itemId, highlightFilterId, sessionAssets) {
  let fetchData;
  if (sessionAssets) {
    // Defer reading the selected case until the child mounts. Plot.getData
    // aborts this request if a filter change removes the child.
    const url = ctrl.data.url.replaceAll("${itemId}", () => encodeURIComponent(itemId));
    const plot = { type: ctrl.type, data: { url } };
    fetchData = { resolve: signal => sessionAssets.resolve(plot, signal) };
  } else {
    // The trusted board format carries membership on the controller.
    fetchData = { ...ctrl.fetchData };
    fetchData.url = fetchData.urlTemplate.replace("${itemId}", itemId);
    delete fetchData.urlTemplate;
    delete fetchData.itemIds;
    delete fetchData.getItemIdsFromFilter;
    delete fetchData.autoFetchOnFilterChange;
  }

  const layout = sessionAssets ? structuredClone(ctrl.layout ?? {}) : { ...ctrl.layout };
  if (highlightFilterId != null) {
    layout.filterId = highlightFilterId;
  }
  if (layout.title) {
    layout.title = sessionAssets
      ? layout.title.replaceAll("${itemId}", () => itemId)
      : layout.title.replace("${itemId}", itemId);
  }

  const ComponentClass = getComponentFromType(ctrl.type);
  const component = new ComponentClass({ itemId, fetchData, layout });
  const size = sessionAssets ? ctrl.position : layout;

  // The group's saved controller will create this viewer again on load.
  return new Box({
    x: 0,
    y: 0,
    width: size?.width,
    height: size?.height,
    component,
    persist: false,
  });
}
