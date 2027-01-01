// Read per-case results in order and adapt direct JavaScript requests.
//
// readItems keeps labels and colours aligned with the selected cases.
// sourceFromFetchData adapts JavaScript settings to a plot's source interface.
// fetchPlotData runs a direct request with the caller's stores and dimensions.

import { getDataFilterFunc } from "../../filters/getDataFilterFunc.js";
import * as d3 from "d3v7";

export function sourceFromFetchData(settings) {
  if (!settings || !Object.keys(settings).length) {
    return null;
  }
  return {
    fetchData: settings,
    perItem: !!settings.urlTemplate,
    config: settings.dataFilterConfig,
    get dimensionNames() {
      return settings.getUrlFromDimensions?.dimensionNames;
    },
    get derivedDataName() {
      return settings.derivedDataName;
    },
    // Indexed JavaScript requests have always followed slider previews.
    updateDuringBrushing: !!settings.getUrlFromDimensions,
    read(query) {
      return readRequest(settings, query);
    },
  };
}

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

// A direct request and a named source use the same ordered snapshot.
function itemConfig(config, dataset, ids) {
  if (!dataset) {
    if (!config) {
      return config;
    }
    const result = { ...config };
    for (const field of ["itemLabels", "cPropertyValues"]) {
      if (config[field]) {
        result[field] = config[field].slice(0, ids.length);
      }
    }
    return result;
  }

  const byId = new Map(dataset.data.map(row => [row.itemId, row]));
  const rows = ids.map(id => byId.get(id));
  const result = { ...config, itemLabels: rows.map(row => row?.label) };
  if (config?.cProperty) {
    result.cPropertyValues = rows.map(row => row?.[config.cProperty]);
  }
  return result;
}

/** Snapshot case metadata before reading files. Without a reader, return the URLs. */
export async function readItems({ urlTemplate, ids, dataset, config, read, encodeIds = false }) {
  const snapshot = itemConfig(config, dataset, ids);
  const urls = ids.map(id => {
    if (encodeIds) {
      return urlTemplate.replaceAll("${itemId}", () => encodeURIComponent(id));
    }
    // Direct JavaScript requests substitute the raw ID at the first placeholder.
    return urlTemplate.replace("${itemId}", () => id);
  });

  let payload;
  if (read) {
    payload = await Promise.all(urls.map(url => read(url)));
  } else if (urls.length === 1) {
    payload = { url: urls[0], itemId: ids[0] };
  } else {
    payload = { urls, itemIds: ids.slice() };
  }
  return { payload, config: snapshot };
}

export async function fetchPlotData(settings, stores, dimensions, requestState) {
  const store = stores?.find(entry => entry.name === settings.derivedDataName);
  return readRequest(settings, { derivedData: store?.data, dimensions, requestState });
}

async function readRequest(settings, query) {
  const { dataset, derivedData, dimensions, requestState = {} } = query;
  const signal = query.signal ?? settings.signal;
  if (settings.resolve) {
    return settings.resolve(signal);
  }
  const fetchData = { ...settings, signal };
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
    const ids = query.itemIds ?? fetchData.itemIds;
    if (!ids) {
      return null;
    }

    // Snapshot the same prefix of IDs, labels and colour keys before starting any reads.
    const limit = Math.max(0, fetchData.maxItems ?? ids.length);
    itemsOnPlot = ids.slice(0, limit);
    const results = await readItems({
      urlTemplate: fetchData.urlTemplate,
      ids: itemsOnPlot,
      dataset,
      config,
      read: urlOnly ? null : url => readData(url, fetchData),
    });
    payload = results.payload;
    config = results.config;
  } else if (fetchData.derivedDataName !== undefined) {
    if (!derivedData) {
      return null;
    }
    payload = derivedData;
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
