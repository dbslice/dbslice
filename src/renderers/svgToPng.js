// Export the complete SVG viewport, including axes and margins, as a PNG Blob.
//
// svgToPng uses the SVG's own attributes and inline styles. The host decides
// whether to preview, save or download the resulting image.

export async function svgToPng(svg, { scale = 2, background = "white", margin = {} } = {}) {
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError("PNG scale must be a positive finite number.");
  }

  const viewBox = svg.viewBox.baseVal;
  const hasViewBox = viewBox.width > 0 && viewBox.height > 0;
  // A board plot draws its axes in the overflow of the inner SVG viewport.
  // A standalone page normally includes the margins in the viewport already.
  const { top = 0, right = 0, bottom = 0, left = 0 } = margin;
  const contentWidth = hasViewBox ? viewBox.width : svg.clientWidth || svg.width.baseVal.value;
  const contentHeight = hasViewBox ? viewBox.height : svg.clientHeight || svg.height.baseVal.value;
  const width = contentWidth + left + right;
  const height = contentHeight + top + bottom;
  if (!(width > 0 && height > 0)) {
    throw new RangeError("SVG export requires a positive width and height.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not create a canvas for PNG export.");
  }

  // Freeze responsive dimensions on the copy. Preserve a non-zero viewBox origin.
  const copy = svg.cloneNode(true);
  // Axes and legend text use currentColor, which the page can supply.
  copy.style.color = getComputedStyle(svg).color;
  const x = (hasViewBox ? viewBox.x : 0) - left;
  const y = (hasViewBox ? viewBox.y : 0) - top;
  copy.setAttribute("viewBox", `${x} ${y} ${width} ${height}`);
  // Only the board needs CSS positioning. Leaving it on the image would
  // apply the host's offset again and crop the right and bottom axes.
  for (const property of ["width", "height", "position", "left", "top", "right", "bottom"]) {
    copy.style.removeProperty(property);
  }
  copy.setAttribute("width", canvas.width);
  copy.setAttribute("height", canvas.height);

  const xml = new XMLSerializer().serializeToString(copy);
  const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(image, 0, 0);
  } finally {
    URL.revokeObjectURL(url);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("Could not encode the canvas as a PNG."));
      }
    }, "image/png");
  });
}
