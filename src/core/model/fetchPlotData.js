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
  for (const [i, name] of settings.dimensionNames.entries()) {
    const dimension = dimensions?.find((entry) => entry.name === name);
    const value = dimension?.state.value;
    if (value == null) {
      return undefined;
    }

    const offset = settings.offsets?.[i] ?? 0;
    const multiplier = settings.multipliers?.[i] ?? 1;
    const step = settings.steps?.[i] ?? 1;
    const min = settings.min?.[i];
    const max = settings.max?.[i];

    let index = (value + offset) * multiplier;
    if (settings.snaps?.[i] && step) {
      index = Math.round(index / step) * step;
    }
    if (min != null) {
      index = Math.max(index, min);
    }
    if (max != null) {
      index = Math.min(index, max);
    }
    url = url.replace(`\${indx${i}}`, parseInt(index));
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

    // Selection and label arrays can change together while the requests are pending.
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

    const urls = itemsOnPlot.map((id) => fetchData.urlTemplate.replace("${itemId}", id));
    if (urlOnly) {
      payload = urls.length === 1
        ? { url: urls[0], itemId: itemsOnPlot[0] }
        : { urls, itemIds: itemsOnPlot.slice() };
    } else {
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

  if (dimensionUrl !== undefined && result != null && !result.__noUpdate) {
    requestState.lastUrl = dimensionUrl;
  }
  return result;
}

export { fetchPlotData };
