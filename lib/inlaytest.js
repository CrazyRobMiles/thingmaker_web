/* The inlay test print: a small box, like any other, whose walls are covered
in samples of an inlay - each cut a different depth into the wall and its
inlay left a different clearance all round in its pocket - to print and see
which fills its pocket flush, with nothing standing proud of the surface.

Each wall is one depth (DEPTHS: front, right, back, left, going round as
seen from above), labelled along its top; along it are the samples, one for
each clearance (CLEARANCES), each labelled under it. The samples are stamps
(lib/stamp.js) - text inlaid in a colour of its own, as a decoration's is -
and the labels are engraved, not inlaid. The lid has nothing on it; print
just the base. */
import { CaseSpec, Design, Placement } from "./design.js";
import { fmtG } from "./numbers.js";

export const DEPTHS = [0.4, 0.6, 0.8, 1.0];
export const CLEARANCES = [0.0, 0.05, 0.1, 0.15, 0.2];
// What each sample says: wide and narrow strokes, corners and curves.
const SAMPLE = "W#8";
const SAMPLE_COLOUR = "#c03030";

const SAMPLE_W = 14.0;
const SAMPLE_H = 9.0;
const STEP = SAMPLE_W + 2.0;
const SIDE = CLEARANCES.length * STEP + 4.0; // the case's inside width and depth
const LABEL_H = 4.0;
const HEADING_H = 5.0;
const HEIGHT = 30.0;

/** The test design: {name} given, or "Inlay test". */
export function inlayTestDesign(name = "Inlay test") {
  const kase = new CaseSpec("test", { style: "Square", width: SIDE, depth: SIDE, height: HEIGHT, min_width: SIDE, min_depth: SIDE });
  const design = new Design({ name, cases: [kase] });
  const walls = ["front", "right", "back", "left"];
  const x0 = (SIDE - CLEARANCES.length * STEP + (STEP - SAMPLE_W)) / 2.0;
  // (Bottom up: the clearances' labels, the samples, the wall's depth - all below the lid's skirt.)
  const yLabel = 2.0;
  const ySample = yLabel + LABEL_H + 1.0;
  const yHeading = ySample + SAMPLE_H + 1.5;
  walls.forEach((wall, w) => {
    const depth = DEPTHS[w];
    const stamp = (id, x, y, width, height, params) => design.placements.push(new Placement(id, "Stamp", kase.id, {
      surface: wall, mount: "outside", x, y, params: { stamp_width: width, stamp_height: height, ...params } }));
    const engraved = (text, size) => ({ text_text: text, text_size: size, text_depth: 0.4, text_inlay: "no" });
    stamp(`${wall}_depth`, x0, yHeading, CLEARANCES.length * STEP - (STEP - SAMPLE_W), HEADING_H,
      engraved(`${fmtG(depth)}mm deep`, 4.0));
    CLEARANCES.forEach((clearance, c) => {
      const x = x0 + c * STEP;
      stamp(`${wall}_${c}`, x, ySample, SAMPLE_W, SAMPLE_H, { text_text: SAMPLE, text_size: 7.0, text_depth: depth,
        text_inlay: "yes", text_clearance: clearance, text_colour: SAMPLE_COLOUR });
      stamp(`${wall}_${c}_label`, x, yLabel, SAMPLE_W, LABEL_H, engraved(fmtG(clearance), 3.0));
    });
  });
  design.relayout();
  return design;
}
