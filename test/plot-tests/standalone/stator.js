// Supply the same stator cases and profiles to both hosts.
//
// The exit extracts have their own sample coordinates. Keep each case's
// original span values and join its metadata and profile by ID.

const [figure, lean, exit] = await Promise.all([
  fetch("../../fixtures/hub-loss-29.json").then((response) => response.json()),
  fetch("../../fixtures/stator-lean.json").then((response) => response.json()),
  fetch("../../fixtures/stator-exit.json").then((response) => response.json()),
]);

export const rows = figure.items.map((item) => {
  const angle = lean[item.itemId];
  const record = exit[item.itemId];
  if (!Number.isFinite(angle) || !record?.data.length) {
    throw new Error(`Missing measurements for ${item.itemId}`);
  }
  return {
    ...item,
    compound_lean: angle,
    Separation: record.Separation,
    "Inlet angle": record.alpha_in,
    "Mass flow": record["Mass flow"],
    "Midspan loss": record.Yp_mid,
    "Tip loss": record.Yp_tip,
  };
});

export const { property } = figure;
export const inputs = ["Inlet angle", "Mass flow", "Midspan loss", "Tip loss"];
export const categories = [...new Set(rows.map((row) => row.Separation))].sort();
export const colourDomain = [...new Set(rows.map((row) => row.compound_lean))];

export const layout = { xLabel: "Hub loss (Yp_hub)", yLabel: "Cases" };
export const axes = { xProperty: "compound_lean", yProperty: property, cProperty: "compound_lean" };
const leanKey = {
  legendTitle: "Lean (°)",
  legendFormat: ".3f",
  colourMap: ["#236b9f", "#bf5727"],
};
export const scatterLayout = {
  ...leanKey,
  noAxesAutoScale: true,
  xLabel: "Compound lean (°)",
  yLabel: "Hub loss (Yp_hub)",
  yTickFormat: ".3f",
  toolTipXFormat: ".3f",
  toolTipYFormat: ".8f",
};
export const countsLayout = { xLabel: "Cases" };
export const rankLayout = { xLabel: "Rank correlation with hub loss" };
export const profileLayout = {
  ...leanKey,
  cSet: colourDomain,
  lineWidth: 1.5,
  xAxisLabel: "Exit loss (Yp)",
  yAxisLabel: "Span fraction",
  xRange: [-0.1, 0.6],
  yRange: [0, 1],
};

export function profiles(items) {
  return items.map(({ itemId, compound_lean }) => ({
    itemId,
    label: itemId,
    cKey: compound_lean,
    data: exit[itemId].data,
  }));
}
