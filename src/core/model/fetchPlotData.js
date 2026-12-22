// Resolve declarative plot data sources and apply the selected transform.
//
// fetchPlotData reads a snapshot of the selection. The caller owns requestState
// and retains it only for a result that the plot accepts.

import { getDataFilterFunc } from "../../filters/getDataFilterFunc.js";
import * as d3 from "d3v7";

async function readData(url, { csv, text, buffer, signal }) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }

  if (csv) {
    const contents = await response.text();
    return d3.csvParse(contents);
  }
  if (text) {
    return response.text();
  }
  if (buffer) {
    return response.arrayBuffer();
  }
  return response.json();
}

function resolveDimensionUrl(settings, dimensions) {
  let url = settings.urlTemplate;
  for (const [dimensionIndex, name] of settings.dimensionNames.entries()) {
    const dimension = dimensions?.find((entry) => entry.name === name);
    const value = dimension?.state.value;
    if (value == null) {
      return undefined;
    }

    const offset = settings.offsets?.[dimensionIndex] ?? 0;
    const multiplier = settings.multipliers?.[dimensionIndex] ?? 1;
    const step = settings.steps?.[dimensionIndex] ?? 1;
    const min = settings.min?.[dimensionIndex];
    const max = settings.max?.[dimensionIndex];

    // Apply the offset in dimension units. Snapping and bounds use file indices.
    let fileIndex = (value + offset) * multiplier;
    if (settings.snaps?.[dimensionIndex] && step) {
      fileIndex = Math.round(fileIndex / step) * step;
    }
    if (min != null) {
      fileIndex = Math.max(fileIndex, min);
    }
    if (max != null) {
      fileIndex = Math.min(fileIndex, max);
    }
    url = url.replace(`\${indx${dimensionIndex}}`, parseInt(fileIndex));
  }
  return url;
}

async function fetchPlotData(fetchData, derivedData, dimensions, requestState = {}) {
  const callback = fetchData.formatDataFunc || fetchData.dataFilterFunc;
  const transform = callback || getDataFilterFunc(fetchData.dataFilterType);
  const urlOnly = fetchData.dataMode === "url";
  let config = fetchData.dataFilterConfig;
  let itemsOnPlot = null;
  let dimensionUrl;
  let payload;

  if (fetchData.url !== undefined) {
    const url = fetchData.url;
    payload = urlOnly ? { url } : await readData(url, fetchData);
  } else if (fetchData.urlTemplate !== undefined) {
    if (!fetchData.itemIds) {
      return null;
    }

    // Snapshot the same prefix of IDs, labels and colour keys before starting any reads.
    const limit = Math.max(0, fetchData.maxItems ?? fetchData.itemIds.length);
    itemsOnPlot = fetchData.itemIds.slice(0, limit);
    if (config) {
      config = { ...config };
      if (config.itemLabels) {
        config.itemLabels = config.itemLabels.slice(0, limit);
      }
      if (config.cPropertyValues) {
        config.cPropertyValues = config.cPropertyValues.slice(0, limit);
      }
    }

    const urls = itemsOnPlot.map((itemId) => fetchData.urlTemplate.replace("${itemId}", itemId));
    if (urlOnly) {
      payload = urls.length === 1
        ? { url: urls[0], itemId: itemsOnPlot[0] }
        : { urls, itemIds: itemsOnPlot.slice() };
    } else {
      // Promise.all keeps each response at the position of its source item.
      payload = await Promise.all(urls.map((url) => readData(url, fetchData)));
    }
  } else if (fetchData.derivedDataName !== undefined) {
    const store = derivedData?.find((entry) => entry.name === fetchData.derivedDataName);
    if (!store) {
      return null;
    }
    payload = store.data;
  } else if (fetchData.getUrlFromDimensions !== undefined) {
    dimensionUrl = resolveDimensionUrl(fetchData.getUrlFromDimensions, dimensions);
    if (dimensionUrl === undefined) {
      return undefined;
    }
    if (dimensionUrl === requestState.lastUrl) {
      return { __noUpdate: true };
    }
    payload = urlOnly ? { url: dimensionUrl } : await readData(dimensionUrl, fetchData);
  } else {
    return undefined;
  }

  if (payload?.__noUpdate) {
    return payload;
  }

  let result = payload;
  if (callback && callback.length >= 3) {
    // Older custom callbacks explicitly take the item list and options separately.
    result = await callback(payload, itemsOnPlot, config);
  } else if (transform) {
    result = await transform(payload, { itemsOnPlot, config });
  }

  // Only a usable result can suppress another request for the same dimension URL.
  if (dimensionUrl !== undefined && result != null && !result.__noUpdate) {
    requestState.lastUrl = dimensionUrl;
  }
  return result;
}

export { fetchPlotData };
