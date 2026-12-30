// Scoped to the figure so an editor and a standalone document can use the
// same controls without importing board styles or changing the surrounding note.

export const figureStyle = `
.dbslice-figure {
  box-sizing: border-box;
  min-width: 0;
  margin: 20px 0;
  padding: clamp(12px, 2.5%, 20px);
  border: 1px solid #cfdcd8;
  background: white;
  color: #172e39;
  font: 14px/1.5 system-ui, sans-serif;
  overflow-wrap: anywhere;
  color-scheme: light;
}
.dbslice-figure .figure-head, .dbslice-figure .figure-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.dbslice-figure .figure-head { margin-bottom: 12px; justify-content: space-between; }
.dbslice-figure .figure-title { font-size: 16px; font-weight: 630; letter-spacing: -.02em; }
.dbslice-figure .figure-actions { gap: 6px; }
.dbslice-figure .figure-actions button {
  padding: 4px 8px;
  font: 500 12px/1.35 system-ui, sans-serif;
  border-radius: 4px;
  color: #50606d;
  cursor: pointer;
  border: 1px solid #dce1e5;
  background: transparent;
  box-shadow: none;
  height: auto;
}
.dbslice-figure .figure-actions button[aria-pressed=true] {
  color: #284e6b;
  border-color: #b6cadb;
  background: #e9f1f8;
}
.dbslice-figure .figure-actions button:hover {
  color: #203e55;
  border-color: #8ca6ba;
}
.dbslice-figure .figure-actions button:disabled { cursor: default; opacity: .55; }
.dbslice-figure .figure-model {
  aspect-ratio: 16 / 9;
  min-height: 250px;
  max-height: 500px;
  width: 100%;
}
.dbslice-figure .figure-model[role=alert] { aspect-ratio: auto; min-height: 0; color: #934024; }
.dbslice-figure .figure-model pre { white-space: pre-wrap; }
.dbslice-figure .figure-model canvas { cursor: grab; }
.dbslice-figure .figure-model canvas:active { cursor: grabbing; }
@media (pointer: coarse) {
  .dbslice-figure .figure-actions button { min-height: 34px; }
}
.dbslice-figure :focus-visible { outline: 2px solid #236b9f; outline-offset: 2px; }
.dbslice-figure svg { display: block; width: 100%; max-width: 100%; }
.dbslice-figure details { margin-top: 8px; border-top: 1px solid #d5dfdd; padding: 9px 0 0; }
.dbslice-figure summary { cursor: pointer; color: #50606d; font-size: 13px; }
.dbslice-figure output { color: #172e39; font-variant-numeric: tabular-nums; font-weight: 600; }
.dbslice-figure .figure-ids { font: 12px/1.6 ui-monospace, monospace; margin-top: 8px; }
`;
