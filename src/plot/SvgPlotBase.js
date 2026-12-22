// Create the local SVG surface and optional tooltip for a plot.
//
// SvgPlotBase leaves scales, marks and interaction to the concrete plot.

import * as d3 from "d3v7";
import { Plot } from "./Plot.js";

export class SvgPlotBase extends Plot {
  createPlotArea() {
    this.addPlotAreaSvg();

    if (this.layout.enableTips === false) {
      return;
    }

    const container = d3.select(`#${this.id}`);
    container.select(".tool-tip").remove();
    container
      .append("div")
      .attr("class", "tool-tip")
      .style("opacity", 0);
  }
}
