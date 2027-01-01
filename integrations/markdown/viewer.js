// Open and edit local Markdown, with an interactive preview and two downloads.
//
// The textarea owns the source. Preview interactions never rewrite the author's
// original selection. Both downloads use the latest edits, even before preview.

import { renderMarkdown } from "./renderMarkdown.js";
import { figureDocument } from "./figure-document.js";
import { attachmentPaths, embedAttachment, MAX_ATTACHMENT_BYTES } from "./markdown.js";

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

function requiredAttachments(text) {
  const selected = {};
  for (const url of attachmentPaths(text)) {
    if (!Object.hasOwn(assets, url)) {
      throw new Error("Choose " + url + " before exporting.");
    }
    selected[url] = assets[url];
  }
  return selected;
}

// A browser cannot open a neighbouring file without the reader choosing it.
// Match filenames only within this note and keep the original Markdown intact.
async function attachFiles(files) {
  const paths = attachmentPaths(source.value);
  // Opening another note replaces assets. Only update the preview or status
  // if the note that started this read is still open.
  const noteAssets = assets;
  try {
    const additions = {};
    for (const file of files) {
      const url = "./assets/" + file.name;
      if (!paths.has(url)) {
        throw new Error("This note does not reference " + file.name + ".");
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        throw new Error(file.name + " exceeds 8 MiB.");
      }
      const buffer = await file.arrayBuffer();
      additions[url] = embedAttachment(url, buffer);
    }

    if (assets === noteAssets) {
      Object.assign(noteAssets, additions);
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
  const noteAssets = assets;
  function readAsset(url, signal) {
    signal?.throwIfAborted();
    if (!Object.hasOwn(noteAssets, url)) {
      throw new Error("Choose " + url + " from your assets folder.");
    }
    const value = noteAssets[url];
    if (/\.json$/i.test(url)) {
      return value;
    }
    return Uint8Array.from(atob(value), character => character.charCodeAt(0)).buffer;
  }

  main.hidden = false;
  if (source) {
    source.hidden = true;
    edit.textContent = "Edit Markdown";
    const paths = attachmentPaths(markdown);
    choose.hidden = [...paths].every(url => Object.hasOwn(noteAssets, url));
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
      attachFiles(files);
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
      preview?.destroy();
      preview = null;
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
      const selected = requiredAttachments(markdown);
      const html = figureDocument(markdown, bundle, css, { assets: selected });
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
