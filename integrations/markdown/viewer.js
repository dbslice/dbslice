// Open and edit local Markdown, with an interactive preview and two downloads.
//
// The textarea owns the source. Preview interactions never rewrite the author's
// original selection. Both downloads use the latest edits, even before preview.

import { renderMarkdown } from "./renderMarkdown.js";
import { figureDocument } from "./figure-document.js";

const main = document.querySelector("#main");
const source = document.querySelector("#source");
const status = document.querySelector("#status");
const filename = document.querySelector("#filename");
const open = document.querySelector("#open");
const file = document.querySelector("#file");
const edit = document.querySelector("#edit");
const save = document.querySelector("#save");
const exportHTML = document.querySelector("#export");

let preview;
let unsaved = false;

function showPreview(markdown) {
  preview?.destroy();
  main.hidden = false;
  if (source) {
    source.hidden = true;
    edit.textContent = "Edit Markdown";
  }
  preview = renderMarkdown(main, markdown);
  const title = main.querySelector("h1")?.textContent || filename?.textContent || "Note";
  document.title = title + " · dbslice";
}

async function openNote(note) {
  open.disabled = true;
  status.textContent = "";
  try {
    const text = note ? await note.text() : initial;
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
      download(figureDocument(markdown, bundle, css), "text/html;charset=utf-8", name);
    } catch (error) {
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
