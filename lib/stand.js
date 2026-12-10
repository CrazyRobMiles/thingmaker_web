/* A stand: feet on the outside of one of a case's walls (its `stand`), so it
stands up on that wall - a case lying on its back (the floor), its lid in
front, stands up with its lid facing forwards - leaning back `stand_tilt`
degrees, the lid tipped up.

Each foot is a part of its own (the case still prints flat), a wedge under
the wall it stands on: its sole is the ground, sloping away from the wall at
the tilt - thickest under the lid's edge, which leaning back lifts - to
`stand_reach` behind the floor's outside (the back tip, which keeps it from
tipping over backwards), and from there a brace up to `stand_height` up the
outside of the floor. Along the wall it's `stand_width` wide, `stand_inset` in from
each end. It's screwed (2.9mm self-tapping screws) through its brace into
the floor, into bosses inside it; the wall it stands on rests on it.

It's worked out in the WALL's frame: u along the outside of the wall
(either way: the feet are alike at each end), s out from it (down, standing
up) and z the case's own (from the floor's outside, -base_thickness, to the
lid's, height + lid_thickness). */
import * as geom from "./geom.js";
import * as Part from "./kernel.js";

export const STAND_SIDES = ["none", "front", "back", "left", "right"];
export const STAND_FIELDS = [
  ["stand", "none", "Stand: the wall it stands up on, on two feet screwed to the outside of the floor - lying on its back, " +
    "its lid in front; none: no stand", STAND_SIDES],
  ["stand_tilt", 15.0, "Stand: how far it leans back from upright (degrees, 0-45)"],
  ["stand_reach", 40.0, "Stand: how far each foot reaches out behind the floor's outside, to keep it from tipping back (mm)"],
  ["stand_height", 30.0, "Stand: how far up the floor's outside each foot is screwed on (mm)"],
  ["stand_width", 12.0, "Stand: each foot's width, along the wall (mm)"],
  ["stand_inset", 15.0, "Stand: how far in each foot is from its end of the wall (mm)"],
];

export const MAX_TILT = 45.0;
// The sole's thickness under the wall at the front tip (mm).
const SOLE = 3.0;
// The screws: 2.9mm self-tapping, their heads 5.5mm across, with this much
// of the foot under each head.
const SCREW = 2.9;
const HEAD = 6.0;
const UNDER_HEAD = 3.5;
// Bosses inside the floor for the screws to hold in.
export const BOSS_RADIUS = 3.5;
export const BOSS_HEIGHT = 4.0;
const SKIN = 0.8;
// How far up the floor (as fractions of stand_height) the two screws are.
const SCREWS_AT = [0.35, 0.75];

/** The wall's frame (u, s, z) in the case's frame, u along it from one end of its outside face. */
export function wallFrame(kase, side) {
  const W = kase.width, D = kase.depth, t = kase.wall_thickness;
  if (side === "front") return geom.fromAxes([-1, 0, 0], [0, -1, 0], [0, 0, 1], [W + t, -t, 0]);
  if (side === "back") return geom.fromAxes([1, 0, 0], [0, 1, 0], [0, 0, 1], [-t, D + t, 0]);
  if (side === "left") return geom.fromAxes([0, 1, 0], [-1, 0, 0], [0, 0, 1], [-t, -t, 0]);
  if (side === "right") return geom.fromAxes([0, -1, 0], [1, 0, 0], [0, 0, 1], [W + t, D + t, 0]);
  throw new Error(`no wall ${side}`);
}

/** The wall's outside length. */
function wallLength(kase, side) {
  const t = kase.wall_thickness;
  return (side === "front" || side === "back" ? kase.width : kase.depth) + 2 * t;
}

/** Whether the case has a stand. */
export function hasStand(kase) {
  return Boolean(kase.stand) && kase.stand !== "none";
}

/** The feet's part ids. */
export function footParts(kase) {
  return hasStand(kase) ? [`${kase.id}.foot1`, `${kase.id}.foot2`] : [];
}

/** Where each foot starts along the wall (u). */
function footStarts(kase) {
  const L = wallLength(kase, kase.stand);
  return [kase.stand_inset, L - kase.stand_inset - kase.stand_width];
}

/** The foot's outline, in (s, z): from the wall's outside up to the lid's
edge, the sole - SOLE thick under the floor's outside, and thicker towards
the lid, which leaning back lifts - back to the back tip, stand_reach behind
the floor (and as far up its outside as the sole's slope takes it), and the
brace from there to stand_height up the floor's outside. */
export function footOutline(kase) {
  const top = kase.height + kase.lid_thickness;
  const back = -kase.base_thickness;
  const tan = Math.tan((kase.stand_tilt * Math.PI) / 180);
  const front = [SOLE + (top - back) * tan, top];
  const tip = [SOLE - kase.stand_reach * tan, back - kase.stand_reach];
  return [[0, top], [0, back], [-kase.stand_height, back], tip, front];
}

/** The lowest z of the foot's outline (its bottom, in the case's z) at `s`:
under the floor's outside, where a screw's head is. */
function lowestZ(kase, s) {
  const pts = footOutline(kase);
  let low = Infinity;
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    if ((a[0] - s) * (b[0] - s) > 0 || a[0] === b[0]) return;
    low = Math.min(low, a[1] + ((s - a[0]) * (b[1] - a[1])) / (b[0] - a[0]));
  });
  return low;
}

/** The foot's own frame (lying on its side, its outline on the bed: x = s,
y = z, up = u) in the case's frame, for the foot `i` (0 or 1). */
export function footMatrix(kase, i) {
  const u0 = footStarts(kase)[i];
  // (Its outline in x, y, its width up z from u0: x = s, y = z, z = u.)
  return geom.mul(wallFrame(kase, kase.stand), geom.fromAxes([0, 1, 0], [0, 0, 1], [1, 0, 0], [u0, 0, 0]));
}

/** The screws' places (s along the floor's outside, from the wall, inwards). */
function screwS(kase) {
  return SCREWS_AT.map((f) => -f * kase.stand_height);
}

/** A foot, in its own frame: its outline, stand_width thick, with its two
screw holes up through the brace and into the floor, counterbored for the
heads. */
export function foot(kase) {
  const solid = Part.makePrism(footOutline(kase), kase.stand_width);
  const back = -kase.base_thickness;
  const middle = kase.stand_width / 2.0;
  // (Holes along the case's z: the foot's own y.)
  const cuts = screwS(kase).map((s) => {
    const low = lowestZ(kase, s) - 1.0;
    const shank = Part.makeCylinder(SCREW / 2.0 + 0.2, back - low + 1.0, [s, low, middle], [0, 1, 0]);
    const headTop = back - UNDER_HEAD;
    if (headTop <= low + 1.0) return shank;
    const head = Part.makeCylinder(HEAD / 2.0, headTop - low, [s, low, middle], [0, 1, 0]);
    return shank.fuse(head);
  });
  return cuts.reduce((shape, cut) => shape.cut(cut), solid);
}

/** [bosses, pilot holes] in the case's frame: the bosses inside the floor
for the screws, and their holes up from the floor's outside. */
export function floorParts(kase) {
  const bosses = [];
  const holes = [];
  const wall = wallFrame(kase, kase.stand);
  for (const u0 of footStarts(kase)) {
    for (const s of screwS(kase)) {
      const [x, y] = geom.applyPoint(wall, [u0 + kase.stand_width / 2.0, s, 0]);
      bosses.push(Part.makeCylinder(BOSS_RADIUS, BOSS_HEIGHT + 0.01, [x, y, -0.01]));
      holes.push(Part.makeCylinder(0.4 * SCREW, kase.base_thickness + BOSS_HEIGHT - SKIN + 0.01, [x, y, -kase.base_thickness - 0.01]));
    }
  }
  return [Part.compound(bosses), Part.compound(holes)];
}

/** The bosses' bounds in the case's frame: [[x0, x1, y0, y1, z0, z1]...]. */
export function bossBounds(kase) {
  if (!hasStand(kase)) return [];
  const wall = wallFrame(kase, kase.stand);
  const out = [];
  for (const u0 of footStarts(kase)) {
    for (const s of screwS(kase)) {
      const [x, y] = geom.applyPoint(wall, [u0 + kase.stand_width / 2.0, s, 0]);
      out.push([x - BOSS_RADIUS, x + BOSS_RADIUS, y - BOSS_RADIUS, y + BOSS_RADIUS, 0.0, BOSS_HEIGHT]);
    }
  }
  return out;
}

/** What's wrong with a case's stand settings, or null. */
export function standProblem(kase) {
  if (!hasStand(kase)) return null;
  if (!(kase.stand_tilt >= 0 && kase.stand_tilt <= MAX_TILT)) return `its stand's tilt must be 0 to ${MAX_TILT} degrees`;
  for (const name of ["stand_reach", "stand_height", "stand_width"]) {
    if (!(kase[name] > 0)) return `its stand's ${name.slice(6)} must be more than 0`;
  }
  if (kase.stand_inset < 0) return "its stand's inset can't be negative";
  const L = wallLength(kase, kase.stand);
  if (2 * (kase.stand_inset + kase.stand_width) > L + 1e-6) return `its stand's feet don't fit along its ${kase.stand} wall (${L}mm)`;
  return null;
}
