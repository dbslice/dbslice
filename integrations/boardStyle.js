// Shared note styling, scoped to the surrounding board in each host.

export const boardStyle = `
.dbslice-board { margin-block: 1em; }
.dbslice-board .dbslice-plot-box {
  border-radius: 5px;
  box-shadow: inset 0 0 0 1px #ced8dc;
}
.dbslice-board-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
}
.dbslice-board-controls output {
  margin-left: auto;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.dbslice-board .dbslice-metadata-buttons {
  flex-wrap: wrap;
  align-content: start;
  gap: 4px;
  overflow-y: auto;
}
.dbslice-board .dbslice-category.highlighted { box-shadow: inset 0 0 0 2px #2457a6; }
.dbslice-board .dbslice-category:disabled { opacity: .45; cursor: default; }
.dbslice-board-controls button[aria-pressed=true],
.dbslice-board .dbslice-category[aria-pressed=true] {
  background: #e9f1f8;
  color: #224f71;
}
.dbslice-board-frame {
  position: relative;
  background: white;
  color: #172f36;
  border-radius: 5px;
  overflow: hidden;
}
.dbslice-board .plot-title { font-size: 15px; font-weight: 600; line-height: 1.25; }
.dbslice-board .tool-tip {
  position: absolute;
  pointer-events: none;
  width: max-content;
  max-width: 96%;
  padding: 6px 9px;
  font: 12px/1.4 system-ui, sans-serif;
  background: #172f36;
  color: white;
  border-radius: 4px;
}
.dbslice-board .dbslice-model { background: #e0e0e0; }
.dbslice-board .dbslice-model .plot-area { cursor: grab; }
.dbslice-board .dbslice-model .plot-area:active { cursor: grabbing; }
.dbslice-board-controls:empty { display: none; }
.dbslice-board-controls button,
.dbslice-board button.dbslice-category {
  padding: 4px 8px;
  font: 500 12px/1.35 system-ui, sans-serif;
  border-radius: 4px;
  color: var(--text-muted, #50606d);
  cursor: pointer;
  border: 1px solid #dce1e5;
  background: transparent;
  box-shadow: none;
  height: auto;
}
.dbslice-board-controls button:hover,
.dbslice-board .dbslice-category:enabled:hover { border-color: #8ca6ba; }
.dbslice-board-controls details { margin-left: auto; font-size: 13px; }
.dbslice-board-controls summary { cursor: pointer; }
.dbslice-board-controls .figure-ids {
  font: 12px/1.6 ui-monospace, monospace;
  overflow-wrap: anywhere;
  margin-top: 8px;
}
.dbslice-board pre { white-space: pre-wrap; overflow-wrap: anywhere; }
.dbslice-board-frame { font: 14px/1.5 system-ui, sans-serif; color-scheme: light; }
`;
