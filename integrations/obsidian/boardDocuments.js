// Keep a note's selection while Obsidian recycles its Markdown sections.
//
// BoardDocuments owns a NoteSession per open view and source file.
// Each Obsidian window shares one lazy WebGL manager across its views.

import { WebGLManager } from "dbslice";
import { blockSources, MAX_ATTACHMENT_BYTES, NoteSession } from "dbslice/markdown";

// The note reader restricts URLs to ./assets/<filename>. Resolve each one
// beside the source note, which can be embedded in a different file.
async function readAttachment(vault, folder, url, signal) {
  signal.throwIfAborted();
  const path = folder + url.slice(2);
  const file = vault.getAbstractFileByPath(path);
  const binary = /\.glb$/i.test(url);
  const kind = binary ? "model" : "dataset";
  if (!file?.stat) {
    throw new Error(`Missing ${kind} in the vault at ${path}.`);
  }
  const tooLarge = `The ${kind} exceeds 8 MiB.`;
  if (file.stat.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(tooLarge);
  }
  const content = binary ? await vault.readBinary(file) : await vault.read(file);
  signal.throwIfAborted();
  // The file can change while the vault read is pending.
  const bytes = binary ? content.byteLength : new TextEncoder().encode(content).byteLength;
  if (bytes > MAX_ATTACHMENT_BYTES) {
    throw new Error(tooLarge);
  }
  return content;
}

function closeNote(note) {
  note.host.notes.delete(note);
  note.groups.clear();
  note.session.dispose();
}

export class BoardDocuments {
  constructor(plugin) {
    this.plugin = plugin;
    this.windows = new Map();
    const workspace = plugin.app?.workspace;
    if (workspace) {
      for (const event of ["layout-change", "file-open", "active-leaf-change"]) {
        plugin.registerEvent(workspace.on(event, () => this.updateViews()));
      }
      plugin.registerEvent(workspace.on("window-close", (_, win) => this.closeWindow(win)));
    }
  }

  forWindow(win) {
    let host = this.windows.get(win);
    if (!host) {
      host = {
        notes: new Set(),
        blocks: new Set(),
        webgl: new WebGLManager({ window: win }),
        close: () => this.closeWindow(win),
      };
      this.windows.set(win, host);
      win.addEventListener("pagehide", host.close);
    }
    return host;
  }

  attach(host, element, context) {
    const { workspace, vault } = this.plugin.app ?? {};
    const { sourcePath, docId } = context;
    const view = workspace?.getLeavesOfType("markdown")
      .find(leaf => leaf.view.containerEl.contains(element))?.view;
    // The pane survives a switch to Source mode, even if the docId changes.
    const owner = view ?? docId;
    let note = [...host.notes].find(entry => entry.owner === owner && entry.path === sourcePath);
    if (!note) {
      note = { host, owner, view, file: view?.file, path: sourcePath, groups: new Map() };
    }

    const text = view?.file?.path === sourcePath ? view?.getViewData?.() : undefined;
    const markdown = text ?? context.getSectionInfo?.(element)?.text;
    if (note.session && (markdown == null || markdown === note.markdown)) {
      return note;
    }
    const sources = markdown == null ? [] : blockSources(markdown);
    if (note.session?.matchesSources(sources)) {
      note.markdown = markdown;
      return note;
    }

    const folder = sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1);
    const session = new NoteSession({
      webgl: host.webgl,
      readAsset: (url, signal) => readAttachment(vault, folder, url, signal),
      sources,
    });
    note.session?.dispose();
    note.session = session;
    note.markdown = markdown;
    host.notes.add(note);
    if (!note.groups.size) {
      return note;
    }

    // An edit to a declaration can leave neighbouring sections mounted.
    // Rebind those sections, skipping old blocks awaiting replacement.
    const current = new Set(sources.map(source => source.trim()));
    for (const [block] of note.groups.values()) {
      if (current.has(block.source.trim())) {
        block.mount();
      }
    }
    return note;
  }

  detach(note, key) {
    note.groups.delete(key);
    // A pane may temporarily have no rendered sections. A standalone preview
    // keeps its session until its last child unloads, including while hidden.
    if (!note.view && !note.groups.size) {
      closeNote(note);
    }
  }

  updateViews() {
    const leaves = this.plugin.app.workspace.getLeavesOfType("markdown");
    const views = new Set(leaves.map(leaf => leaf.view));
    for (const host of this.windows.values()) {
      for (const note of host.notes) {
        const { view, file } = note;
        if (view && (view.file !== file || !views.has(view))) {
          closeNote(note);
        }
      }
      // Switching tabs can hide or reveal a model without resizing its board.
      host.webgl.requestRender();
    }
  }

  closeWindow(win) {
    const host = this.windows.get(win);
    if (!host) {
      return;
    }
    this.windows.delete(win);
    win.removeEventListener("pagehide", host.close);
    for (const note of host.notes) {
      closeNote(note);
    }
    for (const block of host.blocks) {
      block.unload();
    }
    host.webgl.dispose();
  }

  destroy() {
    for (const win of this.windows.keys()) {
      this.closeWindow(win);
    }
  }
}
