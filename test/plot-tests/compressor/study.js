// Mount the same session from a local folder or the hosted sample.
//
// The host reports the case count and can reset all criteria. The session
// supplies the pressure selector and the other linked plots.

import { Context } from "../../../build/dbslice.js";
import { readStudy } from "../../../integrations/dbsliceAI.js";
import { compressorSession } from "./session.js";

const get = id => document.getElementById(id);

function bindToolbar(context) {
  const filter = context.getFilter("cases");
  const rows = context.getDataset(filter.datasetId).data;

  function showSelection({ itemIds }) {
    get("count").textContent = itemIds.length + " of " + rows.length + " cases";
  }
  filter.itemIdsInFilter.subscribe(showSelection);
  showSelection(filter.itemIdsInFilter.state);
  get("clear").onclick = () => {
    filter.prepareState([
      { property: "pexit", selectedKeys: [] },
      { property: "Yp_hub", range: [] },
    ], { replace: true })();
  };
}

async function openStudy(readAsset) {
  get("open").hidden = true;
  get("error").textContent = "";
  const context = new Context();
  try {
    const study = await readStudy({ id: "sample-compressor", readAsset });
    const session = compressorSession(study);
    const boards = await context.addSessionFromSpec(session, {
      embedded: true,
      readAsset: study.readAsset,
    });
    get("study").hidden = false;
    for (const board of boards) {
      board.make(get(board.specId));
    }
    bindToolbar(context);
    window.addEventListener("pagehide", event => {
      if (!event.persisted) {
        context.dispose();
      }
    });
  } catch (error) {
    context.dispose();
    get("study").hidden = true;
    get("open").hidden = false;
    get("error").textContent = error.message;
  }
}

get("folder").onchange = event => {
  const files = new Map();
  for (const file of event.target.files) {
    const path = file.webkitRelativePath;
    files.set(path.slice(path.indexOf("/") + 1), file);
  }
  event.target.value = "";
  if (files.size) {
    openStudy(path => {
      const file = files.get(path);
      if (!file) {
        throw new Error(`Missing ${path} in the selected folder.`);
      }
      return file.arrayBuffer();
    });
  }
};

if (new URLSearchParams(location.search).has("sample")) {
  await openStudy(async (path, signal) => {
    const response = await fetch("./sample/" + path, { signal, redirect: "error" });
    if (!response.ok) {
      throw new Error(`Could not read ${path} (HTTP ${response.status}).`);
    }
    return response.arrayBuffer();
  });
}
