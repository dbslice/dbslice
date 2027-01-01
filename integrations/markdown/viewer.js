// Open and edit local Markdown, with an interactive preview and two downloads.
//
// The textarea owns the source. Preview interactions never rewrite the author's
// original selection. Both downloads use the latest edits, even before preview.

import { renderMarkdown } from "./renderMarkdown.js";
import { figureDocument } from "./figure-document.js";
import { modelPaths } from "./markdown.js";
import { MAX_GLB_BYTES, validateGLB } from "../../src/filters/validateGLB.js";

const main = document.querySelector("#main");
const source = document.querySelector("#source");
const status = document.querySelector("#status");
const filename = document.querySelector("#filename");
const open = document.querySelector("#open");
const file = document.querySelector("#file");
const edit = document.querySelector("#edit");
const save = document.querySelector("#save");
const exportHTML = document.querySelector("#export");
const choose = document.querySelector("#choose");
const attachment = document.querySelector("#attachment");

let preview;
let unsaved = false;
let assets = JSON.parse(document.querySelector("#models").textContent);

function readAsset(url) {
  if (!Object.hasOwn(assets, url)) {
    throw new Error("Choose the matching GLB file from your assets folder.");
  }
  return Uint8Array.from(atob(assets[url]), character => character.charCodeAt(0)).buffer;
}

function requiredModels(text) {
  const selected = {};
  for (const url of modelPaths(text)) {
    if (!Object.hasOwn(assets, url)) {
      throw new Error("Choose " + url + " before exporting.");
    }
    selected[url] = assets[url];
  }
  return selected;
}

// A browser cannot open a neighbouring file without the reader choosing it.
// Match filenames only within this note and keep the original Markdown intact.
async function attachModels(files) {
  const paths = modelPaths(source.value);
  // Opening another note replaces assets. Only update the preview or status
  // if the note that started this read is still open.
  const noteAssets = assets;
  try {
    for (const model of files) {
      const url = "./assets/" + model.name;
      if (!paths.has(url)) {
        throw new Error("This note does not reference " + model.name + ".");
      }
      if (model.size > MAX_GLB_BYTES) {
        throw new Error("The model exceeds 8 MiB.");
      }

      const buffer = await model.arrayBuffer();
      const bytes = new Uint8Array(validateGLB(buffer));
      // Limit the number of arguments in each call to String.fromCharCode.
      const chunkBytes = 32768;
      const chunks = [];
      for (let i = 0; i < bytes.length; i += chunkBytes) {
        const chunk = bytes.subarray(i, i + chunkBytes);
        chunks.push(String.fromCharCode(...chunk));
      }
      noteAssets[url] = btoa(chunks.join(""));
    }

    if (assets === noteAssets) {
      showPreview(source.value);
    }
  } catch (error) {
    if (assets === noteAssets) {
      status.textContent = error.message;
    }
  }
}

function showPreview(markdown) {
  preview?.destroy();
  main.hidden = false;
  if (source) {
    source.hidden = true;
    edit.textContent = "Edit Markdown";
    choose.hidden = ![...modelPaths(markdown)].some(url => !Object.hasOwn(assets, url));
    status.textContent = "";
  }
  preview = renderMarkdown(main, markdown, readAsset);
  const title = main.querySelector("h1")?.textContent || filename?.textContent || "Note";
  document.title = title + " · dbslice";
}

async function openNote(note) {
  open.disabled = true;
  status.textContent = "";
  try {
    const text = note ? await note.text() : initial;
    if (note) {
      assets = {};
    }
    filename.textContent = note?.name ?? "stator.md";
    source.value = text;
    unsaved = false;
    edit.disabled = false;
    save.disabled = false;
    exportHTML.disabled = false;
    showPreview(text);
  } catch (error) {
    status.textContent = "Could not open the note. " + error.message;
  } finally {
    open.disabled = false;
  }
}

function download(contents, type, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([contents], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

function initialiseEditor() {
  open.onclick = () => file.click();
  choose.onclick = () => attachment.click();
  attachment.onchange = () => {
    const files = Array.from(attachment.files);
    attachment.value = "";
    if (files.length) {
      attachModels(files);
    }
  };
  file.onchange = () => {
    const [note] = file.files;
    file.value = "";
    if (note && (!unsaved || window.confirm("Discard unsaved changes and open another note?"))) {
      openNote(note);
    }
  };

  source.oninput = () => {
    unsaved = true;
  };
  window.addEventListener("beforeunload", event => {
    if (unsaved) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  edit.onclick = () => {
    if (source.hidden) {
      main.hidden = true;
      source.hidden = false;
      edit.textContent = "Preview";
      source.focus();
    } else {
      showPreview(source.value);
    }
  };

  save.onclick = () => {
    const base = filename.textContent.replace(/\.(md|markdown|txt)$/i, "");
    download(source.value, "text/markdown;charset=utf-8", base + ".md");
    unsaved = false;
  };

  exportHTML.onclick = () => {
    const markdown = source.value;
    const name = filename.textContent.replace(/\.(md|markdown|txt)$/i, "") + ".html";
    status.textContent = "";
    exportHTML.disabled = true;
    try {
      const bundle = document.querySelector("#reader").textContent;
      const css = document.querySelector("#sheet").textContent;
      const models = requiredModels(markdown);
      const html = figureDocument(markdown, bundle, css, { assets: models });
      download(html, "text/html;charset=utf-8", name);
    } catch (error) {
      choose.hidden = false;
      status.textContent = "Could not export HTML. " + error.message;
    } finally {
      exportHTML.disabled = false;
    }
  };

  openNote();
}

window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    preview?.destroy();
  }
});

const initial = JSON.parse(document.querySelector("#note").textContent);
if (source) {
  initialiseEditor();
} else {
  showPreview(initial);
}
