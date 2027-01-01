// Lay out an SVG colour key in scale order, including in a headless document.
//
// drawColourLegend aligns the key with the right edge of the data. It returns
// the space needed above the chart when the key and Y title cannot share a row.

import { format } from "d3v7";
import { svgMargin } from "./svgAxes.js";

const rowHeight = 16;
const labelOffset = 14;

// Allow for wide letters and symbols without requiring browser text measurement.
function textWidth(text) {
  let width = 0;
  for (const letter of text) {
    if (/[ .,:;!'ijl|]/.test(letter)) {
      width += 4;
    } else if (/[MWmw@%]|[^\x20-\x7e]/.test(letter)) {
      width += 12;
    } else if (/[A-Z]/.test(letter)) {
      width += 9;
    } else {
      width += 7;
    }
  }
  return width;
}

function wrapLabel(label, width) {
  const lines = [""];
  let used = 0;
  for (const word of label.match(/\S+\s*|\s+/g) ?? []) {
    if (used && used + textWidth(word) > width) {
      lines.push("");
      used = 0;
    }
    for (const letter of word) {
      const size = textWidth(letter);
      if (used + size > width) {
        lines.push("");
        used = 0;
      }
      lines[lines.length - 1] += letter;
      used += size;
    }
  }
  return lines;
}

export function drawColourLegend(group, { colour, title, yLabel, layout, width, height }) {
  group.selectAll("*").remove();
  if (!colour || layout.legend === false || width <= 0 || height <= 0) {
    return 0;
  }
  const labels = layout.legendFormat ? format(layout.legendFormat) : String;
  const entries = colour.domain().map((value) => ({
    label: labels(value),
    colour: colour(value),
  }));
  if (!entries.length) {
    return 0;
  }
  const maxHeight = height * 0.4;

  group.style("font-family", "system-ui, sans-serif")
    .style("font-size", "11px")
    .style("fill", "currentColor");

  const boxes = [];
  function place(label, offset) {
    if (width < offset + 12) {
      return null;
    }
    const previous = boxes.at(-1);
    const length = offset + textWidth(label);
    const inline = previous && previous.right + 12 + length <= width;
    const x = inline ? previous.right + 12 : 0;
    const top = inline ? previous.top : previous?.bottom ?? 0;
    const lines = length > width ? wrapLabel(label, width - offset) : [label];
    const bottom = top + lines.length * rowHeight;
    if (bottom > maxHeight) {
      return null;
    }
    return { x, top, lines, right: x + length, bottom };
  }

  const legendTitle = layout.legendTitle ?? title;
  const heading = legendTitle && place(legendTitle, 0);
  if (heading) {
    boxes.push({ ...heading, title: true });
  }
  let shown = 0;
  for (const entry of entries) {
    const box = place(entry.label, labelOffset);
    if (!box) {
      break;
    }
    boxes.push({ ...box, entry });
    shown++;
  }

  // Reclaim just enough space for the count, including when the last row is full.
  while (shown < entries.length) {
    const count = "+" + (entries.length - shown);
    const fullLabel = count + " more";
    let box = null;
    if (textWidth(fullLabel) <= width) {
      box = place(fullLabel, 0);
    }
    if (!box) {
      box = place(count, 0);
    }

    if (!box && boxes.length) {
      // Removing the heading frees a slot without hiding another entry.
      const removed = boxes.pop();
      if (removed.entry) {
        shown--;
      }
      continue;
    }

    const hidden = entries.slice(shown).map((entry) => entry.label).join(", ");
    if (!box) {
      group.append("title").text(hidden);
      return 0;
    }
    boxes.push({ ...box, hidden });
    break;
  }

  for (const box of boxes) {
    const row = group.append("g").attr("transform", `translate(${box.x},${box.top})`);
    if (box.entry) {
      row.attr("class", "legend-entry");
      row.append("rect").attr("y", 3).attr("width", 10).attr("height", 10)
        .attr("fill", box.entry.colour);
    } else if (box.hidden) {
      row.attr("class", "legend-overflow").append("title").text(box.hidden);
    }
    const text = row.append("text");
    if (box.title) {
      text.attr("class", "legend-title").attr("font-weight", 600);
    }
    box.lines.forEach((line, i) => {
      text.append("tspan").attr("x", box.entry ? labelOffset : 0)
        .attr("y", 12 + i * rowHeight).text(line);
    });
  }
  // The browser can measure the final text. Server-side SVG documents may
  // have no layout engine, so keep the conservative widths used for wrapping.
  const margin = { ...svgMargin, ...layout.margin };
  const bounds = group.node().getBBox?.();
  const right = bounds?.width ? bounds.x + bounds.width : Math.max(...boxes.map((b) => b.right));
  const x = Math.max(0, width - right);
  const label = layout.yLabel ?? yLabel;
  const labelEnd = label ? 3 - margin.left + textWidth(`↑ ${label}`) : 0;
  const singleRow = boxes.at(-1).bottom === rowHeight;
  const shared = singleRow && (!label || x >= labelEnd + 14);
  const y = (shared ? 1 : 3) - margin.top;
  group.attr("transform", `translate(${x},${y})`);
  return shared ? 0 : Math.min(maxHeight, boxes.at(-1).bottom + 5);
}
