/* A band round a case's walls, for a decoration that carries on round the
corners (the case's "around" decoration).

The band is the outside of the walls unrolled: s runs along it, round the
case anticlockwise seen from above (left to right across each wall, as seen
from outside), from -length/2 at the middle of the wall opposite the one
it's centred on (the case's band_centre: the front, unless it says
otherwise), through 0 at the middle of that one, to length/2 back at the
middle of the opposite one; v is the
case's own z. Its picture and text are drawn in (s, v) as a face's are
(decoration.drawLayers()), then what's cut, and the inlays, are made in (s,
v, w) - w out of the case, 0 on its outside - and put round the case:
moved into place along each wall and bevel, bent round each rounded corner.

The upright corners are parts of cylinders (MusicBox, Rounded) or flat
(Bevelled, Square), so the band unrolls exactly - nothing's stretched. The
outline's the case's outside at its walls: [-t, W + t] x [-t, D + t], its
corners shaped as the case's style shapes them.

A Round or Oval case's wall (lib/curved.js) is a circle or an ellipse all
the way round: its band is that, measured along it - an upright wall of
any shape unrolls flat, so nothing's stretched there either. Its "walls"
are the quarters of it facing front, right, back and left, so it can be
centred on any of them. */
import * as geom from "./geom.js";
import { Section, extrudeSection, makeBox } from "./kernel.js";
import { curvedSize, ellipseAlong, isCurved, tightest as tightestRadius } from "./curved.js";

// The walls a band can be centred on (the case's band_centre), and the one
// opposite each, where its ends meet.
export const BAND_CENTRES = ["front", "right", "back", "left"];
const OPPOSITE = { front: "back", back: "front", left: "right", right: "left" };
// The walls in the order the band goes round them (anticlockwise, seen from above).
const ROUND = ["back", "left", "front", "right"];

/** [kind, size] of a case's outside upright corners: ["round", radius],
["bevel", how far along each side] or ["square", 0]. */
export function outsideCorner(kase) {
  const t = kase.wall_thickness;
  // (A Round or Oval case's: as round as its outside is where it's tightest.)
  if (isCurved(kase)) {
    const [a, b] = curvedSize(kase).map((d) => d / 2.0 + t);
    return ["round", tightestRadius(a, b)];
  }
  const most = (Math.min(kase.width, kase.depth) + 2 * t) / 2.0 - 0.01;
  // (As cases.js shapes them; a panel case's outside is its one-piece base's.)
  if (kase.style === "MusicBox") return ["round", Math.min(5.0, most)];
  if (kase.style === "Rounded" && kase.edge > 0) return ["round", Math.min(kase.edge, most)];
  if (kase.style === "Bevelled" && kase.edge > 0) return ["bevel", Math.min(kase.edge, most)];
  return ["square", 0.0];
}

/** The band round `kase`: {length, height: [v0, v1], segments: [{from, to
(in s), kind: "line" | "arc", side: the wall a line's along (or null), and
for a line: start [x, y], direction [dx, dy]; for an arc: centre [x, y],
radius, start (its angle in radians at \`from\`)}]}. */
export function bandPath(kase) {
  if (isCurved(kase)) return curvedPath(kase);
  const t = kase.wall_thickness;
  const [x0, y0, x1, y1] = [-t, -t, kase.width + t, kase.depth + t];
  const [kind, c] = outsideCorner(kase);
  const [xm, ym] = [(x0 + x1) / 2.0, (y0 + y1) / 2.0];
  // Each wall, anticlockwise: where it starts and ends, its middle, and the corner after it.
  const walls = {
    back: { start: [x1 - c, y1], end: [x0 + c, y1], middle: [xm, y1],
      corner: [[x0 + c, y1 - c], Math.PI / 2, [x0 + c, y1], [x0, y1 - c]] },
    left: { start: [x0, y1 - c], end: [x0, y0 + c], middle: [x0, ym],
      corner: [[x0 + c, y0 + c], Math.PI, [x0, y0 + c], [x0 + c, y0]] },
    front: { start: [x0 + c, y0], end: [x1 - c, y0], middle: [xm, y0],
      corner: [[x1 - c, y0 + c], -Math.PI / 2, [x1 - c, y0], [x1, y0 + c]] },
    right: { start: [x1, y0 + c], end: [x1, y1 - c], middle: [x1, ym],
      corner: [[x1 - c, y1 - c], 0.0, [x1, y1 - c], [x1 - c, y1]] },
  };
  const centre = BAND_CENTRES.includes(kase.band_centre) ? kase.band_centre : "front";
  const raw = [];
  const line = (a, b, side) => raw.push({ kind: "line", start: a, end: b, side });
  const corner = ([middle, angle, a, b]) => {
    if (kind === "round") raw.push({ kind: "arc", centre: middle, radius: c, angle });
    else if (kind === "bevel") line(a, b, null);
  };
  // Anticlockwise from the middle of the wall opposite the centre one, round to it again.
  const first = OPPOSITE[centre];
  const order = [0, 1, 2, 3].map((i) => ROUND[(ROUND.indexOf(first) + i) % 4]);
  line(walls[first].middle, walls[first].end, first);
  corner(walls[first].corner);
  for (const side of order.slice(1)) {
    line(walls[side].start, walls[side].end, side);
    corner(walls[side].corner);
  }
  line(walls[first].start, walls[first].middle, first);
  const segments = [];
  let s = 0.0;
  for (const r of raw) {
    let length;
    if (r.kind === "arc") {
      length = (r.radius * Math.PI) / 2.0;
      segments.push({ from: s, to: s + length, kind: "arc", side: null, centre: r.centre, radius: r.radius, start: r.angle });
    } else {
      length = Math.hypot(r.end[0] - r.start[0], r.end[1] - r.start[1]);
      if (length < 1e-9) continue;
      segments.push({ from: s, to: s + length, kind: "line", side: r.side, start: r.start,
        direction: [(r.end[0] - r.start[0]) / length, (r.end[1] - r.start[1]) / length] });
    }
    s += length;
  }
  // With 0 at the middle of the centre wall.
  const middle = segments.find((g) => g.side === centre);
  const zero = middle.from + Math.hypot(walls[centre].middle[0] - middle.start[0], walls[centre].middle[1] - middle.start[1]);
  for (const g of segments) {
    g.from -= zero;
    g.to -= zero;
  }
  return { length: s, height: [-kase.base_thickness, kase.height + kase.lid_thickness], segments };
}

// The middle of each wall of a Round or Oval case: its angle round the ellipse.
const FACING = { front: -Math.PI / 2, right: 0.0, back: Math.PI / 2, left: Math.PI };

/** bandPath() for a Round or Oval case: its outside, an ellipse, in four
quarters (each facing a wall), all of kind "ellipse": {along (curved.js's
ellipseAlong(), from the middle of the wall opposite the centre one), radii
[a, b]}. */
function curvedPath(kase) {
  const t = kase.wall_thickness;
  const [a, b] = curvedSize(kase).map((d) => d / 2.0 + t);
  const zeroAngle = FACING[BAND_CENTRES.includes(kase.band_centre) ? kase.band_centre : "front"];
  const along = ellipseAlong(kase.width / 2.0, kase.depth / 2.0, a, b, zeroAngle - Math.PI);
  const length = along.length;
  const segments = [0, 1, 2, 3].map((k) => ({ from: -length / 2.0 + (k * length) / 4.0, to: -length / 2.0 + ((k + 1) * length) / 4.0,
    kind: "ellipse", side: null, along, radii: [a, b] }));
  return { length, height: [-kase.base_thickness, kase.height + kase.lid_thickness], segments };
}

const OVERLAP = 0.02;

/** The 4x4 matrix taking a line segment's band frame (s, v, w) into the case. */
function lineMatrix(g) {
  const [dx, dy] = g.direction;
  // (Out of the case: the direction turned a quarter clockwise.)
  const out = [dy, -dx, 0];
  const origin = [g.start[0] - g.from * dx, g.start[1] - g.from * dy, 0];
  return geom.fromAxes([dx, dy, 0], [0, 0, 1], out, origin);
}

/** Where the band point (s, v, w) is in the case, on segment `g`. */
function onSegment(g, [s, v, w]) {
  if (g.kind === "line") {
    const [dx, dy] = g.direction;
    const along = s - g.from;
    return [g.start[0] + along * dx + w * dy, g.start[1] + along * dy - w * dx, v];
  }
  // (Its along starts at the band's start, s = -length/2.)
  if (g.kind === "ellipse") return [...g.along.at(s + g.along.length / 2.0, w), v];
  const angle = g.start + (s - g.from) / g.radius;
  const r = g.radius + w;
  return [g.centre[0] + r * Math.cos(angle), g.centre[1] + r * Math.sin(angle), v];
}

/** Where the band point (s, v, w) is in the case: on the segment it's in -
past a corner's ends, the wall's on either side (so a corner's piece, which
reaches a hair past them, meets its neighbours exactly). */
function onPath(path, p) {
  const s = p[0];
  const segments = path.segments;
  let g = segments.find((x) => x.kind === "line" ? s >= x.from - OVERLAP && s <= x.to + OVERLAP : s >= x.from && s <= x.to);
  if (!g) g = s < segments[0].from ? segments[0] : segments[segments.length - 1];
  return onSegment(g, p);
}

/** Where two flat stretches of the band meet at an angle (a bevel's
corners, or a square case's), `a` then `b`: {point, normal (the plane
halving the angle between them, facing along the band), reach (how far
past the corner a piece from w0 to w1 must go to fill up to that plane)},
or null where they carry straight on. */
function mitre(a, b, w0, w1) {
  const [ax, ay] = a.direction;
  const [bx, by] = b.direction;
  const cross = ax * by - ay * bx;
  if (Math.abs(cross) < 1e-9) return null;
  const n = [ax + bx, ay + by];
  const size = Math.hypot(n[0], n[1]);
  const along = a.to - a.from;
  return {
    point: [a.start[0] + along * ax, a.start[1] + along * ay],
    normal: [n[0] / size, n[1] / size],
    // (tan of half the turn, times the most the piece reaches either side of the face.)
    reach: (Math.abs(cross) / (1.0 + ax * bx + ay * by)) * Math.max(Math.abs(w0), Math.abs(w1)) + 0.1,
  };
}

/** Everything on the far side of a mitre's plane (the way the band goes),
the plane moved `shift` along it. */
function pastMitre(m, shift) {
  const L = 100000.0;
  const [nx, ny] = m.normal;
  return makeBox(L, L, L, [shift, -L / 2.0, -L / 2.0])
    .transformed(geom.fromAxes([nx, ny, 0.0], [-ny, nx, 0.0], [0.0, 0.0, 1.0], [m.point[0], m.point[1], 0.0]));
}

// How far a mitred piece reaches past its mitre into the next: a hair, so
// they overlap and fuse into one solid (meeting face to face, they needn't).
const MITRE_LAP = 0.005;

/** A solid made from `section` (in the band's (s, v)), from w0 to w1 out of
the case, put round it (in the case frame): moved into place along the
walls and bevels, bent round the rounded corners. null if it's empty.

Where two flat stretches meet at an angle (a bevel's corners), their
pieces are mitred: each carries on past the corner and is cut off at the
plane halving the angle, so their floors meet there exactly. (Cut off
square, one's floor would reach past the other's, undercutting it, or
leave a fin standing between them.) */
export function bandSolid(kase, section, w0, w1, path = null) {
  path = path || bandPath(kase);
  const pieces = [];
  const [v0, v1] = path.height;
  const segments = path.segments;
  const count = segments.length;
  for (let i = 0; i < count; i++) {
    const g = segments[i];
    const [prev, next] = [segments[(i + count - 1) % count], segments[(i + 1) % count]];
    const before = g.kind === "line" && prev.kind === "line" ? mitre(prev, g, w0, w1) : null;
    const after = g.kind === "line" && next.kind === "line" ? mitre(g, next, w0, w1) : null;
    // (A corner's piece reaches a hair into its neighbours, so they're one
    // solid: bent, its faces at the ends don't meet theirs triangle for
    // triangle.)
    const lap = g.kind !== "line" ? OVERLAP : 0.0;
    const [from, to] = [g.from - (before ? before.reach : lap), g.to + (after ? after.reach : lap)];
    const strip = Section.square(to - from, v1 - v0 + 200.0).translate(from, v0 - 100.0);
    const piece = section.intersect(strip);
    if (piece.isEmpty()) continue;
    // (Every piece put in place by the same sum, so where they overlap
    // they're the same; a mitred one along its own line, past its ends too.)
    // (Bent finely enough to follow a curve: a sixteenth of its radius, where it's tightest.)
    const tightest = g.kind === "arc" ? g.radius : g.kind === "ellipse" ? tightestRadius(...g.radii) : 0;
    let solid = extrude(piece, w0, w1).bent((p) => (before || after ? onSegment(g, p) : onPath(path, p)),
      tightest > 0 ? Math.max(0.1, tightest / 16.0) : 0);
    if (before) solid = solid.common(pastMitre(before, -MITRE_LAP));
    if (after) solid = solid.cut(pastMitre(after, MITRE_LAP));
    if (!solid.isNull()) pieces.push(solid);
  }
  if (!pieces.length) return null;
  return pieces[0].fuse(pieces.slice(1));
}

function extrude(section, w0, w1) {
  return extrudeSection(section, w1 - w0, w0);
}

/** [[wall, [from, to] (in s), 4x4 matrix]...]: each stretch of the band
along a wall (the one opposite its centre in two halves), and the matrix taking it (s, v, 0)
to that wall's outside face's own frame, as decorations and stamps on the
face are drawn - for moving what's drawn on one onto the other.
`faceFrame(wall)` gives the face's case_matrix. */
export function wallStretches(kase, faceFrame, path = null) {
  path = path || bandPath(kase);
  return path.segments.filter((g) => g.kind === "line" && g.side)
    .map((g) => [g.side, [g.from, g.to], geom.mul(geom.inverseRigid(faceFrame(g.side)), lineMatrix(g))]);
}
