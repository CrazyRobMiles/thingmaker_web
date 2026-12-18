/* The design model: what a thingmaker JSON file contains, and where every
case, part, surface, hinge and placement (a placed device or subassembly)
ends up in space. No geometry kernel and no GUI, so the editor and the
builder share exactly the same placement maths.

Design files are JSON, laid out by dumpDesign() so that saving a design
again changes nothing that hasn't changed.

Frames
------
world      The assembled design. Root cases are placed by their own
           position/rotation; a case on the far side of a hinge is placed by
           that hinge (see case_matrices()).
case       A case's own frame: the cavity is X 0..width, Y 0..depth,
           Z 0..height, the floor is below Z=0. "front" is the Y=0 wall,
           "back" the Y=depth wall, "left" the X=0 wall and "right" the
           X=width wall.
part       Each case is printed as two physical parts, "<case>.base" and
           "<case>.lid", each in the frame its geometry is built (and
           printed) in. The base's part frame is the case frame; the lid is
           printed open side up and flipped onto the base by lidMatrix().
surface    Each case has six surfaces things can be placed on. A surface
           frame has its origin at one corner of the surface, u (X) and v
           (Y) running across it and n (Z) pointing away from the material.
           "inside" mounts put the bulk in the cavity; "outside" mounts put
           it outside the case. Seen from the side the bulk is on, u runs
           left to right and v runs upwards.
placement  A placed device's or subassembly's own frame (see
           lib/devices.js). Its position on a surface is the minimum corner
           of its (rotated) footprint. */
import * as files from "#files";
import * as geom from "./geom.js";
import * as catalogue from "./catalogue.js";
import * as band from "./band.js";
import * as decoration from "./decoration.js";
import * as stand from "./stand.js";
import { curvedSize, isCurved } from "./curved.js";
import { deepCopy, dumps, fmtF, fmtG, mod, compareValues, toFloat, roundHalfEven, repr, sorted } from "./numbers.js";

export const FORMAT = "thingmaker-design";
export const VERSION = 2;

export const SURFACES = ["bottom", "top", "front", "back", "left", "right"];
// The surfaces that are the base's walls (the lid's skirt fits over their tops).
export const WALLS = ["front", "back", "left", "right"];
export const MOUNTS = ["inside", "outside"];
export const EDGES = ["back", "front", "left", "right"];
export const ROTATIONS = [0, 90, 180, 270];
// The most filaments a part can be printed in (as many as Bambu Studio can paint).
export const MAX_FILAMENT = 18;
// Case styles the editor offers.
export const CASE_STYLES = ["MusicBox", "Square", "Rounded", "Bevelled", "Round", "Oval", "Frame"];
// (Round and Oval: see lib/curved.js.)
export { CURVED_STYLES, curvedSize, isCurved } from "./curved.js";
// A picture frame (style "Frame") - see FRAME_FIELDS.
export const FRAME = "Frame";
export const FRAME_PROFILES = ["flat", "bevelled", "rounded"];
// A frame's settings, only used (and only written to the file) for a frame:
// name, default, description[, choices].
export const FRAME_TYPES = ["full", "simple", "tiled"];
export const FRAME_FIELDS = [
  ["frame_type", "full", "Frame: full - a back (a tray, with room behind the picture) held in by turn buttons; simple - " +
    "just the frame, with a hook hole, and the picture's plate snapping into it from behind; tiled - no frame, the " +
    "picture's plate in tiles bolted together behind it, for a picture bigger than the printer's bed", FRAME_TYPES],
  ["frame_width", 12.0, "Frame: width of the frame round the picture's plate (mm)"],
  ["frame_lip", 5.0, "Frame: how far its front overlaps the edges of the picture's plate (mm)"],
  ["frame_front", 3.0, "Frame: thickness of its front, in front of the picture (mm)"],
  ["frame_profile", "bevelled", "Frame: its front's outside edge and the edge round the picture - flat, bevelled or rounded " +
    "(by the case's edge setting)", FRAME_PROFILES],
];
// A frame's height (how far it stands out behind its picture) when none is given.
export const FRAME_HEIGHT = 15.0;
/** Whether a case is a picture frame. */
export function isFrame(kase) {
  return kase.style === FRAME;
}

/** Whether a case is a simple picture frame: the frame and the picture's
plate, snapped into it. */
export function isSimpleFrame(kase) {
  return isFrame(kase) && kase.frame_type === "simple";
}

/** Whether a case is a tiled artwork: a picture frame with no frame, its
picture's plate printed in tiles that bolt together behind it. */
export function isTiledFrame(kase) {
  return isFrame(kase) && kase.frame_type === "tiled";
}

// A tiled artwork's tiles: each has a rim TILE_RIM thick round its back edges,
// the case's height deep; next to each other, they're bolted together through
// blocks across the seam between them (half on each tile, TILE_BLOCK_REACH
// out from the seam each way and TILE_BLOCK_LENGTH along it), an M3 bolt
// through both halves into a nut in a socket in the far half. Along each edge
// the blocks are no more than TILE_FIXING_SPACING apart, the first and last
// TILE_FIXING_END in from its ends (at most a quarter of the way along). The
// tiles are cut apart leaving TILE_SEAM_GAP between them, so they fit.
export const TILE_RIM = 2.0;
export const TILE_BLOCK_REACH = 9.0;
export const TILE_BLOCK_LENGTH = 12.0;
export const TILE_FIXING_SPACING = 100.0;
export const TILE_FIXING_END = 30.0;
export const TILE_SEAM_GAP = 0.1;
// The least the rims can be deep, for the bolts and their nuts.
export const MIN_TILE_DEPTH = 10.0;
export const MAX_TILES = 12;
// A top tile's hanger: a block on the back of its top rim, halfway along, with a
// keyhole (as a simple frame's hook hole) in its back, this far down from the
// tile's top edge to the keyhole's middle.
export const TILE_HANGER_DOWN = 9.0;
// The printers' beds (lib/bambu.js's bedSize, which a test checks): [width, depth] (mm).
export const PRINTER_BEDS = { P1S: [256, 256], H3C: [330, 320] };

/** A tiled artwork's tiles: [[part id, [x0, y0, x1, y1] (case frame - the
picture's plate is X -t..width+t, Y -t..depth+t, its top the +Y side)]...],
the top row first, each row left to right: <case>.tile_<row>_<column>. */
export function tiles(kase) {
  const t = kase.wall_thickness;
  const [n, m] = [kase.tiles_across, kase.tiles_down];
  const x = (i) => -t + ((kase.width + 2 * t) * i) / n;
  const y = (j) => -t + ((kase.depth + 2 * t) * j) / m;
  const out = [];
  for (let r = 1; r <= m; r++) {
    for (let c = 1; c <= n; c++) out.push([`${kase.id}.tile_${r}_${c}`, [x(c - 1), y(m - r), x(c), y(m - r + 1)]]);
  }
  return out;
}

/** Where along an edge from `a` to `b` its bolted blocks go. */
function fixingsAlong(a, b) {
  const length = b - a;
  const end = Math.min(TILE_FIXING_END, length / 4.0);
  const n = Math.max(2, Math.ceil((length - 2 * end) / TILE_FIXING_SPACING - 1e-9) + 1);
  return Array.from({ length: n }, (_, i) => a + end + ((length - 2 * end) * i) / (n - 1));
}

/** A tiled artwork's bolted blocks: [{axis: the bolt's (0: along X, across a
seam running up; 1: along Y), at: the seam's X (or Y), along: the block's
middle along the seam}...] (case frame). The bolt's head is on the low side
of the seam, its nut on the high side. */
export function tileFixings(kase) {
  const all = tiles(kase).map(([, box]) => box);
  const out = [];
  for (const [x0, y0, x1, y1] of all) {
    // (Each seam once: from the tile on its low side.)
    if (all.some((b) => Math.abs(b[0] - x1) < 1e-6 && Math.abs(b[1] - y0) < 1e-6)) {
      for (const along of fixingsAlong(y0, y1)) out.push({ axis: 0, at: x1, along });
    }
    if (all.some((b) => Math.abs(b[1] - y1) < 1e-6 && Math.abs(b[0] - x0) < 1e-6)) {
      for (const along of fixingsAlong(x0, x1)) out.push({ axis: 1, at: y1, along });
    }
  }
  return out;
}

/** How far behind the back of a tiled artwork's plate its bolts are (case frame Z). */
export function tileBoltHeight(kase) {
  return Math.max(kase.height / 2.0, kase.height - 5.0);
}

/** How deep a frame's frame is, back to front: from its back (or a simple
frame's, the case's height behind the picture) to its front. */
export function frameHeight(kase) {
  return (isSimpleFrame(kase) ? 0.0 : kase.base_thickness) + kase.height + kase.lid_thickness + kase.frame_front;
}

// A simple frame's hook hole: a keyhole in the back of its top rail (the
// frame's +Y side - the top of its picture), for a screw or nail head
// HOOK_HEAD across with a shank HOOK_SHANK across; the slot runs HOOK_SLOT up
// from the hole, its edges HOOK_LIP thick, the head in a channel HOOK_DEPTH
// deep behind them.
export const HOOK_HEAD = 7.0;
export const HOOK_SHANK = 3.5;
export const HOOK_SLOT = 3.0;
export const HOOK_LIP = 1.6;
export const HOOK_DEPTH = 2.5;
// The width and depth of frame it needs.
export const HOOK_WIDTH = HOOK_HEAD + HOOK_SLOT + 2.0;
export const HOOK_REACH = HOOK_LIP + HOOK_DEPTH + 1.0;
// Styles whose outside edges are all shaped, by the case's `edge`.
export const EDGE_STYLES = ["Rounded", "Bevelled"];
// The thinnest the shaped edges may leave the walls before it's a problem.
export const MIN_EDGE_WALL = 1.0;

// The six sides of a case: which case axis (0 = X/width, 1 = Y/depth,
// 2 = Z/height) each lies across, and whether it's that axis's low or high
// end. A surface is named after the side it's on.
export const SIDE_AXIS = {
  left: [0, "low"], right: [0, "high"], front: [1, "low"], back: [1, "high"], bottom: [2, "low"], top: [2, "high"],
};
export const OPPOSITE_SIDE = { left: "right", right: "left", front: "back", back: "front", bottom: "top", top: "bottom" };

/** The sides a placement on `surfaceName` can stick to: the four next to
that surface. */
export function stickSides(surfaceName) {
  const axis = SIDE_AXIS[surfaceName][0];
  return ["left", "right", "front", "back", "bottom", "top"].filter((side) => SIDE_AXIS[side][0] !== axis);
}

export class DesignError extends Error {}

const surfaceSidesCache = new Map();

/** {side: [direction, end]} for the four case sides next to a surface: which
way across the surface each lies ("u" across, "v" up, as seen from the side
a placement is on) and at which end ("low" or "high"). */
export function surfaceSides(surfaceName, mount = "inside") {
  const key = `${surfaceName}|${mount}`;
  if (!surfaceSidesCache.has(key)) {
    const probe = new CaseSpec("probe", { width: 100.0, depth: 80.0, height: 60.0 });
    const m = surface(probe, surfaceName, mount).case_matrix;
    const out = {};
    for (const side of stickSides(surfaceName)) {
      const [axis, end] = SIDE_AXIS[side];
      for (const [col, direction] of [[0, "u"], [1, "v"]]) {
        if (Math.abs(m[axis][col]) > 0.5) out[side] = [direction, m[axis][col] > 0 ? end : end === "low" ? "high" : "low"];
      }
    }
    surfaceSidesCache.set(key, out);
  }
  return surfaceSidesCache.get(key);
}

/** Which way the device's own X and Y run across its surface when it's
turned by `rotation`: [[direction, positive], [direction, positive]]. */
export function deviceAxes(rotation) {
  const m = footprintMatrix(rotation, 1.0, 1.0);
  return [[1, 0, 0], [0, 1, 0]].map((vec) => {
    const [du, dv] = geom.applyVector(m, vec);
    return Math.abs(du) > 0.5 ? ["u", du > 0] : ["v", dv > 0];
  });
}

function num(value, name) {
  try {
    return toFloat(value);
  } catch (e) {
    throw new DesignError(`${name} must be a number (got ${repr(value)})`);
  }
}

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** A box-style case: a base and a lid. width/depth/height are the INSIDE
dimensions of the cavity; lid_height is the lid's skirt. width and depth
are worked out by Design.relayout(), and so is height if fit_height is set
(it's only written to the file when it's on). decorations: {surface: {text: {...},
image: {...}}}, see lib/decoration.js. */
export class CaseSpec {
  static FIELDS = [
    // name, default, description
    ["style", "MusicBox", "Case style"],
    ["width", 100.0, "Inside width, X (mm)"],
    ["depth", 80.0, "Inside depth, Y (mm)"],
    ["height", 30.0, "Inside height, floor to lid (mm)"],
    ["lid_height", 5.0, "Lid skirt height (mm)"],
    ["join_drop", 0.0, "Lid join below the top (mm): how far down the case the lid's sides come, above its skirt, so it meets the base lower down; 0 = at the top"],
    ["wall_thickness", 3.0, "Wall thickness (mm)"],
    ["base_thickness", 3.0, "Floor thickness (mm)"],
    ["lid_thickness", 3.0, "Lid thickness (mm)"],
    ["edge", 3.0, "Rounded: radius of the outside edges; Bevelled: how far in from each face the bevel goes (mm)"],
    ["min_width", 0.0, "Minimum inside width (mm); 0 = just fit what's placed in it"],
    ["min_depth", 0.0, "Minimum inside depth (mm); 0 = just fit what's placed in it"],
  ];

  // (The fields that may be 0.)
  static MINIMUMS = ["min_width", "min_depth", "join_drop"];

  constructor(id, kwargs = {}) {
    const rest = { ...kwargs };
    this.id = id;
    for (const [name, dflt] of CaseSpec.FIELDS) {
      this[name] = name in rest ? rest[name] : dflt;
      delete rest[name];
    }
    // (A frame is shallower than a box.)
    if (!("height" in kwargs) && isFrame(this)) this.height = FRAME_HEIGHT;
    this.position = "position" in rest ? Array.from(rest.position) : [0.0, 0.0, 0.0];
    delete rest.position;
    this.rotation = "rotation" in rest ? rest.rotation : 0.0;
    delete rest.rotation;
    this.decorations = rest.decorations || {};
    delete rest.decorations;
    this.fit_height = "fit_height" in rest ? rest.fit_height : false;
    delete rest.fit_height;
    // Its own width and depth, set by hand (its minimums), not the other
    // cases' - for a box of its own size, empty or not.
    this.own_size = "own_size" in rest ? rest.own_size : false;
    delete rest.own_size;
    // Nuts on the retaining screws (held in blocks on the inside of the base's
    // walls); off, the screws go into plain holes in the walls.
    this.screw_nuts = "screw_nuts" in rest ? rest.screw_nuts : true;
    delete rest.screw_nuts;
    // Panels: the base made of a floor and four walls bolted together (M3
    // bolts, into nuts or straight into the plastic), butt-jointed with
    // fillets along the inside of the joints; the lid stays one piece.
    this.panels = "panels" in rest ? rest.panels : false;
    delete rest.panels;
    this.panel_bolt_spacing = "panel_bolt_spacing" in rest ? rest.panel_bolt_spacing : 40.0;
    delete rest.panel_bolt_spacing;
    this.panel_nuts = "panel_nuts" in rest ? rest.panel_nuts : false;
    delete rest.panel_nuts;
    // Snap fit: the lid held on by ridges inside its skirt that snap into
    // grooves round the base's walls, in place of the retaining screws.
    this.snap_fit = "snap_fit" in rest ? rest.snap_fit : false;
    delete rest.snap_fit;
    // The filament (from 1: an AMS slot) the case's own parts are printed in - its colour.
    this.filament = "filament" in rest ? rest.filament : 1;
    delete rest.filament;
    // A picture frame's: its shape, and the turn buttons holding its back in.
    for (const [name, dflt] of FRAME_FIELDS) {
      this[name] = name in rest ? rest[name] : dflt;
      delete rest[name];
    }
    this.frame_buttons = "frame_buttons" in rest ? rest.frame_buttons : true;
    delete rest.frame_buttons;
    this.frame_hook = "frame_hook" in rest ? rest.frame_hook : true;
    delete rest.frame_hook;
    // A tiled artwork's: how many tiles across and down.
    for (const name of ["tiles_across", "tiles_down"]) {
      this[name] = name in rest ? rest[name] : 2;
      delete rest[name];
    }
    // A stand: feet on one wall's outside, for it to stand up on (lib/stand.js).
    for (const [name, dflt] of stand.STAND_FIELDS) {
      this[name] = name in rest ? rest[name] : dflt;
      delete rest[name];
    }
    // The wall the band round the walls (its "around" decoration) is centred on.
    this.band_centre = "band_centre" in rest ? rest.band_centre : "front";
    delete rest.band_centre;
    const unknown = Object.keys(rest);
    if (unknown.length) throw new DesignError(`Case ${repr(id)} has unknown field(s): ${sorted(unknown).join(", ")}`);
    this.normalise();
  }

  normalise() {
    if (!CASE_STYLES.includes(this.style)) {
      throw new DesignError(`Case ${repr(this.id)}: unknown style ${repr(this.style)} (known: ${CASE_STYLES.join(", ")})`);
    }
    for (const [name] of CaseSpec.FIELDS.slice(1)) {
      const value = num(this[name], `case ${this.id}.${name}`);
      if (CaseSpec.MINIMUMS.includes(name)) {
        if (value < 0) throw new DesignError(`case ${this.id}.${name} can't be negative`);
      } else if (!(value > 0)) {
        throw new DesignError(`case ${this.id}.${name} must be positive`);
      }
      this[name] = value;
    }
    if (!Array.isArray(this.position) || this.position.length !== 3) throw new DesignError(`case ${this.id}.position must be [x, y, z]`);
    this.position = this.position.map((v) => num(v, `case ${this.id}.position`));
    this.rotation = num(this.rotation, `case ${this.id}.rotation`);
    if (typeof this.fit_height !== "boolean") throw new DesignError(`case ${this.id}.fit_height must be true or false`);
    if (typeof this.own_size !== "boolean") throw new DesignError(`case ${this.id}.own_size must be true or false`);
    if (typeof this.screw_nuts !== "boolean") throw new DesignError(`case ${this.id}.screw_nuts must be true or false`);
    if (typeof this.panels !== "boolean") throw new DesignError(`case ${this.id}.panels must be true or false`);
    if (typeof this.panel_nuts !== "boolean") throw new DesignError(`case ${this.id}.panel_nuts must be true or false`);
    if (typeof this.snap_fit !== "boolean") throw new DesignError(`case ${this.id}.snap_fit must be true or false`);
    if (!Number.isInteger(this.filament) || this.filament < 1 || this.filament > MAX_FILAMENT) {
      throw new DesignError(`case ${this.id}.filament must be a filament number, 1 to ${MAX_FILAMENT}`);
    }
    for (const [name, , , choices] of FRAME_FIELDS) {
      if (choices) {
        if (!choices.includes(this[name])) throw new DesignError(`case ${this.id}.${name} must be one of ${choices.join(", ")}`);
        continue;
      }
      this[name] = num(this[name], `case ${this.id}.${name}`);
      if (!(this[name] > 0)) throw new DesignError(`case ${this.id}.${name} must be positive`);
    }
    if (typeof this.frame_buttons !== "boolean") throw new DesignError(`case ${this.id}.frame_buttons must be true or false`);
    if (typeof this.frame_hook !== "boolean") throw new DesignError(`case ${this.id}.frame_hook must be true or false`);
    for (const name of ["tiles_across", "tiles_down"]) {
      const n = num(this[name], `case ${this.id}.${name}`);
      if (!(Number.isInteger(n) && n >= 1 && n <= MAX_TILES)) throw new DesignError(`case ${this.id}.${name} must be a whole number from 1 to ${MAX_TILES}`);
      this[name] = n;
    }
    for (const [name, , , choices] of stand.STAND_FIELDS) {
      if (choices) {
        if (!choices.includes(this[name])) throw new DesignError(`case ${this.id}.${name} must be one of ${choices.join(", ")}`);
      } else this[name] = num(this[name], `case ${this.id}.${name}`);
    }
    // (A frame hangs, or stands on a stand of its own; a Round or Oval case has no flat wall to stand on.)
    if (isFrame(this) || isCurved(this)) this.stand = "none";
    const standProblem = stand.standProblem(this);
    if (standProblem) throw new DesignError(`case ${this.id}: ${standProblem}`);
    if (!band.BAND_CENTRES.includes(this.band_centre)) {
      throw new DesignError(`case ${this.id}.band_centre must be one of ${band.BAND_CENTRES.join(", ")}`);
    }
    // (A frame's back is one piece, its picture's plate has no sides to
    // drop or snap on: none of these apply.)
    if (isFrame(this)) {
      this.panels = false;
      this.snap_fit = false;
      this.join_drop = 0.0;
    }
    // (A Round or Oval case's walls are curved: no flat panels. Its snap fit is one ring round it: cases.js.)
    if (isCurved(this)) this.panels = false;
    this.panel_bolt_spacing = num(this.panel_bolt_spacing, `case ${this.id}.panel_bolt_spacing`);
    if (!(this.panel_bolt_spacing >= MIN_PANEL_BOLT_SPACING)) {
      throw new DesignError(`case ${this.id}.panel_bolt_spacing must be at least ${MIN_PANEL_BOLT_SPACING}`);
    }
    try {
      this.decorations = decoration.normalise(this.id, this.decorations);
    } catch (e) {
      if (e instanceof decoration.DecorationError) throw new DesignError(e.message);
      throw e;
    }
  }

  /** The base: a frame's is its back, a tray its picture's plate sits on -
  a simple frame's, which has no back, its frame. */
  get base_part() {
    // (A tiled artwork's is its picture's plate: it's all there is, before it's cut into tiles.)
    return this.id + (isSimpleFrame(this) ? ".frame" : isTiledFrame(this) ? ".picture" : isFrame(this) ? ".back" : ".base");
  }

  /** The lid: a frame's is its picture's plate. */
  get lid_part() {
    return this.id + (isFrame(this) ? ".picture" : ".lid");
  }

  /** A frame's frame, round its back and picture, holding them in. */
  get frame_part() {
    return isFrame(this) && !isTiledFrame(this) ? this.id + ".frame" : null;
  }

  /** A tiled artwork's tiles' part ids (see tiles()); [] for anything else. */
  get tile_parts() {
    return isTiledFrame(this) ? tiles(this).map(([pid]) => pid) : [];
  }

  /** A frame's turn buttons, holding its back in (all in one part). */
  get buttons_part() {
    return isFrame(this) && this.frame_type === "full" && this.frame_buttons ? this.id + ".buttons" : null;
  }

  /** Parts made to be in pieces. */
  get loose_parts() {
    return this.buttons_part ? [this.buttons_part] : [];
  }

  /** The part the floor is in: the base, or its own panel. */
  get floor_part() {
    return this.panels && !isFrame(this) ? `${this.id}.floor` : this.base_part;
  }

  /** The part a wall ("front", "back", "left" or "right") is in. */
  wall_part(side) {
    return this.panels && !isFrame(this) ? `${this.id}.${side}` : this.base_part;
  }

  /** The parts the base is in: itself, or its floor and wall panels. */
  get base_parts() {
    return this.panels && !isFrame(this) ? [this.floor_part, ...WALLS.map((side) => this.wall_part(side))] : [this.base_part];
  }

  get parts() {
    // (A tiled artwork's plate is built whole, then cut into its tiles: they're its parts.)
    if (isTiledFrame(this)) return this.tile_parts;
    return [...new Set([...this.base_parts, this.lid_part, ...[this.frame_part, this.buttons_part].filter(Boolean),
      ...stand.footParts(this)])];
  }

  to_dict() {
    const d = { id: this.id };
    for (const [name] of CaseSpec.FIELDS) if (name !== "join_drop" || this.join_drop) d[name] = this[name];
    if (this.fit_height) d.fit_height = true;
    if (this.own_size) d.own_size = true;
    if (!this.screw_nuts) d.screw_nuts = false;
    if (this.snap_fit) d.snap_fit = true;
    if (this.filament !== 1) d.filament = this.filament;
    if (this.band_centre !== "front") d.band_centre = this.band_centre;
    if (stand.hasStand(this)) for (const [name] of stand.STAND_FIELDS) d[name] = this[name];
    if (isFrame(this)) {
      for (const [name] of FRAME_FIELDS) d[name] = this[name];
      if (!this.frame_buttons) d.frame_buttons = false;
      if (!this.frame_hook) d.frame_hook = false;
      if (isTiledFrame(this)) Object.assign(d, { tiles_across: this.tiles_across, tiles_down: this.tiles_down });
    }
    if (this.panels) {
      d.panels = true;
      d.panel_bolt_spacing = this.panel_bolt_spacing;
      d.panel_nuts = this.panel_nuts;
    }
    d.position = [...this.position];
    d.rotation = this.rotation;
    if (Object.keys(this.decorations).length) d.decorations = decoration.compact(this.decorations);
    return d;
  }

  static from_dict(d) {
    const { id, ...rest } = d;
    return new CaseSpec(id, rest);
  }
}

/** A knuckle hinge joining two cases along one edge of each, with its pivot
on the cases' shared rear top edge. cases[0] keeps its own placement;
cases[1] is positioned by the hinge, folded open by open_angle degrees
(0 = shut face to face on top of cases[0], upside down; 180 = opened out
flat behind it). */
export class HingeSpec {
  static FIELDS = [
    ["edge", "back", "Edge of both cases the hinge runs along"],
    ["open_angle", 110.0, "Opening angle for the assembled view (degrees)"],
    ["margin", 10.0, "Distance from each end of the case's outside edge to the hinge (mm)"],
    ["outer_radius", 4.0, "Knuckle radius (mm)"],
    ["knuckles", 0, "Number of knuckles (odd); 0 = about one per 12mm"],
    ["knuckle_gap", 0.5, "Gap between neighbouring knuckles (mm)"],
    ["clearance", 0.4, "Radial clearance round the other case's knuckles (mm)"],
    ["anchor", 4.0, "How far each knuckle's mounting block reaches into the case (mm)"],
    ["pin_grip_diameter", 2.4, "Pin hole in the fixed case's knuckles (mm)"],
    ["pin_turn_diameter", 2.9, "Pin hole in the hinged case's knuckles (mm)"],
    ["pin_inner_diameter", 0.0, "Hole in the innermost knuckle(s), for bolts screwed into it from each end (mm); 0 = off"],
    ["gap", 0.0, "Space between the two cases' lids when the hinge is shut (mm)"],
    ["cable_gap", 0.0, "Gap in the middle of the hinge for a ribbon cable (mm); 0 = none"],
    ["cable_cover", true, "Cover the back of the cable gap"],
    ["open_limit", 110.0, "Angle the hinge stops opening at (degrees); 0 = no stop"],
    ["bolt_head_diameter", 5.0, "Diameter of the heads of the bolts in the ends of the hinge (mm); 0 = none - the lids " +
      "get slots to fit over them"],
    ["bolt_head_height", 3.0, "How far those bolt heads stand out from the ends of the hinge (mm)"],
  ];

  constructor(id, cases, kwargs = {}) {
    const rest = { ...kwargs };
    this.id = id;
    this.cases = Array.from(cases || []);
    for (const [name, dflt] of HingeSpec.FIELDS) {
      this[name] = name in rest ? rest[name] : dflt;
      delete rest[name];
    }
    const unknown = Object.keys(rest);
    if (unknown.length) throw new DesignError(`Hinge ${repr(id)} has unknown field(s): ${sorted(unknown).join(", ")}`);
    this.normalise();
  }

  normalise() {
    if (this.cases.length !== 2 || this.cases[0] === this.cases[1]) throw new DesignError(`Hinge ${repr(this.id)} must join two different cases`);
    if (!EDGES.includes(this.edge)) throw new DesignError(`Hinge ${repr(this.id)}: edge must be one of ${EDGES.join(", ")}`);
    for (const [name, dflt] of HingeSpec.FIELDS.slice(1)) {
      if (typeof dflt === "boolean") {
        if (typeof this[name] !== "boolean") throw new DesignError(`hinge ${this.id}.${name} must be true or false`);
        continue;
      }
      this[name] = num(this[name], `hinge ${this.id}.${name}`);
    }
    this.knuckles = Math.trunc(this.knuckles);
    const id = repr(this.id);
    if (this.gap < 0) throw new DesignError(`Hinge ${id}: gap can't be negative`);
    if (this.margin < 0) throw new DesignError(`Hinge ${id}: margin can't be negative`);
    if (this.cable_gap < 0) throw new DesignError(`Hinge ${id}: cable gap can't be negative`);
    if (this.open_limit && !(this.open_limit > 0 && this.open_limit < 180)) {
      throw new DesignError(`Hinge ${id}: the stop angle must be between 0 and 180 degrees (0 = no stop)`);
    }
    if (this.knuckles && !this.cable_gap && (this.knuckles < 3 || mod(this.knuckles, 2) === 0)) {
      throw new DesignError(`Hinge ${id}: knuckles must be an odd number, 3 or more (or 0 for automatic)`);
    }
  }

  to_dict() {
    const d = { id: this.id, cases: [...this.cases] };
    for (const [name] of HingeSpec.FIELDS) d[name] = this[name];
    return d;
  }

  static from_dict(d) {
    const { id, cases, ...rest } = d;
    return new HingeSpec(id, cases, rest);
  }
}

const PLACEMENT_FIELDS = ["surface", "mount", "x", "y", "rotation", "params", "connector_cuts", "connector_cut_targets", "stick"];

/** One device or subassembly from the catalogue placed on a case surface.
The two are handled in exactly the same way - `kind` says which it is.

connector_cuts: {cut name: true/false} for every connector cut (or
subassembly cutout) it has; any left out of a design file are on.
connector_cut_targets: part ids the connector cuts are applied to (null =
both parts of the case it's in). stick: up to two sides of the case it goes
against. */
export class Placement {
  constructor(id, type, kase, { surface = "bottom", mount = "inside", x = 0.0, y = 0.0, rotation = 0, params = null,
    connector_cuts = null, connector_cut_targets = null, stick = null } = {}) {
    this.id = id;
    this.type = type;
    this.case = kase;
    this.surface = surface;
    this.mount = mount;
    this.x = x;
    this.y = y;
    this.rotation = rotation;
    this.params = { ...(params || {}) };
    this.connector_cuts = connector_cuts;
    this.connector_cut_targets = connector_cut_targets === null || connector_cut_targets === undefined ? null : [...connector_cut_targets];
    this.stick = [...(stick || [])];
    this.normalise();
  }

  normalise() {
    if (!(this.type in catalogue.CATALOG)) {
      throw new DesignError(`${repr(this.id)}: no device or subassembly called ${repr(this.type)} (known: ${sorted(Object.keys(catalogue.CATALOG)).join(", ")})`);
    }
    if (!SURFACES.includes(this.surface)) throw new DesignError(`${repr(this.id)}: surface must be one of ${SURFACES.join(", ")}`);
    if (!MOUNTS.includes(this.mount)) throw new DesignError(`${repr(this.id)}: mount must be one of ${MOUNTS.join(", ")}`);
    this.x = num(this.x, `${this.id}.x`);
    this.y = num(this.y, `${this.id}.y`);
    this.rotation = mod(Math.trunc(num(this.rotation, `${this.id}.rotation`)), 360);
    if (!ROTATIONS.includes(this.rotation)) throw new DesignError(`${repr(this.id)}: rotation must be one of (${ROTATIONS.join(", ")})`);
    this.connector_cuts = this._normalise_cuts(this.connector_cuts);
    const allowed = stickSides(this.surface);
    const bad = this.stick.filter((s) => !allowed.includes(s));
    if (bad.length) {
      throw new DesignError(`${repr(this.id)} on the ${this.surface} can only stick to ${allowed.join(", ")} (not ${bad.join(", ")})`);
    }
    if (new Set(this.stick).size !== this.stick.length || this.stick.length > 2) {
      throw new DesignError(`${repr(this.id)} can stick to at most two different sides`);
    }
    if (this.stick.length === 2 && OPPOSITE_SIDE[this.stick[0]] === this.stick[1]) {
      throw new DesignError(`${repr(this.id)} can't stick to two opposite sides (${this.stick.join(" and ")})`);
    }
  }

  /** A full {name: bool} map of this placement's connector cuts - any not
  given (or all of them, for null) are on, unless the device says one
  starts off. */
  _normalise_cuts(cuts) {
    const all = this.make().connector_cuts();
    const names = all.map((cc) => cc.name);
    if (cuts === null || cuts === undefined) cuts = {};
    else if (!isPlainObject(cuts)) throw new DesignError(`${repr(this.id)}: connector_cuts must map cut names to true/false`);
    const unknown = sorted(Object.keys(cuts).filter((c) => !names.includes(c)));
    if (unknown.length) {
      throw new DesignError(`${repr(this.id)} (${this.type}) has no connector cut or cutout ${unknown.join(", ")} (it has: ${names.join(", ") || "none"})`);
    }
    const out = {};
    for (const cc of all) out[cc.name] = cc.name in cuts ? Boolean(cuts[cc.name]) : !cc.off;
    return out;
  }

  /** "device" for a built-in device, "subassembly" for one made from STL files. */
  get kind() {
    return catalogue.kindOf(this.type);
  }

  /** {side: margin} for the four sides next to its surface. */
  margins() {
    const defaults = catalogue.CATALOG[this.type].all_params();
    const out = {};
    for (const side of stickSides(this.surface)) {
      const key = `margin_${side}`;
      out[side] = key in this.params ? this.params[key] : defaults[key][0];
    }
    return out;
  }

  /** A fresh instance of the device or subassembly class, with this
  placement's parameter overrides - its side margins and recess size turned
  into its own frame for the way round it is on its surface. */
  make() {
    const known = this.type in catalogue.CATALOG;
    const across = {};
    const margins = known ? this.margins() : null;
    for (const [side, [direction, end]] of Object.entries(surfaceSides(this.surface, this.mount))) {
      across[`${direction}|${end}`] = known ? margins[side] : 0.5;
    }
    const recess = { u: this.params.recess_width ?? 0.0, v: this.params.recess_height ?? 0.0 };
    const hole = { u: this.params.recess_hole_across ?? 0.0, v: this.params.recess_hole_up ?? 0.0 };
    const ms = [];
    const well = [];
    const holeOffset = [];
    for (const [direction, positive] of deviceAxes(this.rotation)) {
      const low = across[`${direction}|low`];
      const high = across[`${direction}|high`];
      ms.push(...(positive ? [low, high] : [high, low]));
      well.push(recess[direction]);
      holeOffset.push(positive ? hole[direction] : -hole[direction]);
    }
    try {
      return catalogue.make(this.type, this.id, this.params, { margins: ms, well, holeOffset });
    } catch (e) {
      if (e instanceof DesignError) throw e;
      throw new DesignError(`${repr(this.id)}: ${e.message}`);
    }
  }

  to_dict() {
    return {
      id: this.id, type: this.type, case: this.case, surface: this.surface, mount: this.mount, x: this.x, y: this.y,
      rotation: this.rotation, params: { ...this.params }, connector_cuts: { ...this.connector_cuts },
      connector_cut_targets: this.connector_cut_targets, stick: [...this.stick],
    };
  }

  static from_dict(d) {
    const unknown = sorted(Object.keys(d).filter((k) => !PLACEMENT_FIELDS.includes(k) && !["id", "type", "case"].includes(k)));
    if (unknown.length) throw new DesignError(`${repr(d.id ?? null)} has unknown field(s): ${unknown.join(", ")}`);
    const { id, type, case: kase, ...rest } = d;
    return new Placement(id, type, kase, rest);
  }
}

/** A placed surface: which part it belongs to, its frame within that part
(part_matrix) and within the case (case_matrix), its extent (u 0..width,
v 0..height) and the material thickness placements mount through. */
export class Surface {
  constructor(kase, name, mount, partId, caseMatrix, partMatrix, width, height, thickness) {
    this.case = kase;
    this.name = name;
    this.mount = mount;
    this.part_id = partId;
    this.case_matrix = caseMatrix;
    this.part_matrix = partMatrix;
    this.width = width;
    this.height = height;
    this.thickness = thickness;
  }
}

/** Lid part frame -> case frame: flip the lid (printed open side up) over
about X and sit its plate's inner face on top of the walls. */
export function lidMatrix(kase) {
  return geom.mul(geom.translate(0, kase.depth, kase.height), geom.rotX(180));
}

/** A wall panel's part frame -> case frame: printed lying on its outside
face (Z up from it into the case), the top of the wall towards -Y. */
export function panelMatrix(kase, side) {
  const W = kase.width, D = kase.depth, t = kase.wall_thickness;
  const down = [0, 0, -1];
  if (side === "front") return geom.fromAxes([1, 0, 0], down, [0, 1, 0], [0, -t, 0]);
  if (side === "back") return geom.fromAxes([-1, 0, 0], down, [0, -1, 0], [0, D + t, 0]);
  if (side === "left") return geom.fromAxes([0, -1, 0], down, [1, 0, 0], [-t, 0, 0]);
  if (side === "right") return geom.fromAxes([0, 1, 0], down, [-1, 0, 0], [W + t, 0, 0]);
  throw new DesignError(`Unknown wall ${repr(side)}`);
}

export function partInCaseMatrix(kase, partId) {
  if (partId === kase.lid_part || partId === kase.frame_part || kase.tile_parts.includes(partId)) return lidMatrix(kase);
  if (partId === kase.base_part && !kase.panels) return geom.identity();
  if (partId === kase.buttons_part) return geom.identity();
  const foot = stand.footParts(kase).indexOf(partId);
  if (foot >= 0) return stand.footMatrix(kase, foot);
  if (kase.panels) {
    if (partId === kase.floor_part) return geom.identity();
    for (const side of WALLS) if (partId === kase.wall_part(side)) return panelMatrix(kase, side);
  }
  throw new DesignError(`Part ${repr(partId)} does not belong to case ${repr(kase.id)}`);
}

/** The Surface `name` of `kase` (see the top of this file). */
export function surface(kase, name, mount = "inside") {
  const W = kase.width, D = kase.depth, H = kase.height;
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
  const nX = [-1, 0, 0], nY = [0, -1, 0], nZ = [0, 0, -1];
  // name: [u, v, n, origin, extent u, extent v, thickness, part]
  const table = {
    bottom: [X, Y, Z, [0, 0, 0], W, D, kase.base_thickness, kase.floor_part],
    top: [X, nY, nZ, [0, D, H], W, D, kase.lid_thickness, kase.lid_part],
    front: [nX, Z, Y, [W, 0, 0], W, H, kase.wall_thickness, kase.wall_part("front")],
    back: [X, Z, nY, [0, D, 0], W, H, kase.wall_thickness, kase.wall_part("back")],
    left: [Y, Z, X, [0, 0, 0], D, H, kase.wall_thickness, kase.wall_part("left")],
    right: [nY, Z, nX, [W, D, 0], D, H, kase.wall_thickness, kase.wall_part("right")],
  };
  if (!(name in table)) throw new DesignError(`Unknown surface ${repr(name)}`);
  const [u, v, n, origin, width, height, thickness, partId] = table[name];
  let m = geom.fromAxes(u, v, n, origin);
  if (mount === "outside") {
    // Turn the frame over about its own v axis so n points out of the case,
    // with the origin moved onto the outer face of the material.
    m = geom.mul(m, geom.translate(width, 0, -thickness), geom.rotY(180));
  } else if (mount !== "inside") {
    throw new DesignError(`Unknown mount ${repr(mount)}`);
  }
  const partM = geom.mul(geom.inverseRigid(partInCaseMatrix(kase, partId)), m);
  return new Surface(kase, name, mount, partId, m, partM, width, height, thickness);
}

/** Turn a placement about its own Z by `rotation` and bring its footprint's
minimum corner back to the origin. */
export function footprintMatrix(rotation, nativeWidth, nativeDepth) {
  const shift = { 0: [0, 0], 90: [nativeDepth, 0], 180: [nativeWidth, nativeDepth], 270: [0, nativeWidth] }[rotation];
  return geom.mul(geom.translate(shift[0], shift[1], 0), geom.rotZ(rotation));
}

export function renderedSize(rotation, nativeWidth, nativeDepth) {
  return rotation === 90 || rotation === 270 ? [nativeDepth, nativeWidth] : [nativeWidth, nativeDepth];
}

/** A hinge's pivot frame on one edge of a case, in the case frame: the
origin is the middle of the pivot axis, X runs along the edge, Y points out
of the case and Z up. The pivot lies in line with the outside of the wall,
half the hinge's `gap` above the top of the closed lid. */
export function edgeFrame(kase, edge, gap = 0.0) {
  const W = kase.width, D = kase.depth, h = kase.height + kase.lid_thickness + gap / 2.0;
  const off = kase.wall_thickness;
  if (edge === "back") return geom.fromAxes([1, 0, 0], [0, 1, 0], [0, 0, 1], [W / 2.0, D + off, h]);
  if (edge === "front") return geom.fromAxes([-1, 0, 0], [0, -1, 0], [0, 0, 1], [W / 2.0, -off, h]);
  if (edge === "left") return geom.fromAxes([0, 1, 0], [-1, 0, 0], [0, 0, 1], [-off, D / 2.0, h]);
  if (edge === "right") return geom.fromAxes([0, -1, 0], [1, 0, 0], [0, 0, 1], [W + off, D / 2.0, h]);
  throw new DesignError(`Unknown edge ${repr(edge)}`);
}

// Shorter than this (three knuckles' worth) and a hinge isn't built.
export const MIN_HINGE_LENGTH = 6.0;
// How far a hinge with a cable cover can open before the cover starts to
// pinch the cable.
export const COVER_OPEN_LIMIT = 135.0;
// Retaining screws: M3 bolts in from outside, through the lid's skirt and
// the base's wall, into nuts held in sockets on the inside of the base's
// wall - or, with a case's screw_nuts off, straight into the wall.
export const SCREW_STYLES = ["Square", "MusicBox", "Rounded", "Bevelled"];
export const SCREW_HOLE = 3.2;
// Snap fit (as the wordsearch clock's case has it): a ridge this radius
// round the inside of the lid's skirt, halfway up it, reaching SNAP_ENGAGE
// past the face of the base's wall into a groove SNAP_GAP wider round it. Each ridge stops SNAP_MARGIN short
// of the ends of its wall, and its groove carries on SNAP_EXTEND further.
export const SNAP_RADIUS = 0.5;
export const SNAP_GAP = 0.05;
export const SNAP_ENGAGE = 0.25;
export const SNAP_MARGIN = 15.0;
export const SNAP_EXTEND = 3.0;
// The least wall the groove may leave in the base's stepped wall.
export const SNAP_MIN_WALL = 0.8;

/** The snap fit's ridges and grooves: [{side, axis (along the wall: 0 X, 1
Y), ridge: where the ridge's middle is across the wall, groove: the
groove's (on the face of the base's wall), z,
ridgeRun: [start, end], grooveRun: [start, end]}] in the case frame. */
export function snapRuns(kase) {
  const t = kase.wall_thickness, W = kase.width, D = kase.depth;
  const z = joinHeight(kase) - kase.lid_height / 2.0;
  // Clear of the shaping of the corners too.
  const corner = EDGE_STYLES.includes(kase.style) ? kase.edge + 2.0 : 0.0;
  const out = [];
  for (const side of WALLS) {
    const [across, lowHigh] = SIDE_AXIS[side];
    const axis = 1 - across;
    const length = [W, D][axis] + t;
    const margin = Math.min(Math.max(SNAP_MARGIN, corner), length / 4.0);
    const extend = Math.min(SNAP_EXTEND, margin / 2.0);
    const start = -t / 2.0, end = [W, D][axis] + t / 2.0;
    const base = lowHigh === "low" ? -t / 2.0 : [W, D][across] + t / 2.0;
    const reach = SNAP_RADIUS - SNAP_ENGAGE;
    const lid = lowHigh === "low" ? base - reach : base + reach;
    out.push({ side, axis, ridge: lid, groove: base, z, ridgeRun: [start + margin, end - margin],
      grooveRun: [start + margin - extend, end - margin + extend] });
  }
  return out;
}
export const NUT_ACROSS_FLATS = 5.6;
export const NUT_THICKNESS = 2.7;
export const NUT_TOP_MARGIN = 0.4; // nut socket's top below the base's rim
export const NUT_BLOCK_WALL = 1.2;
export const SCREW_INSET = 5.0;

// Panel cases: the bolts holding the floor and walls together, and the
// blocks inside the walls they screw into.
export const MIN_PANEL_BOLT_SPACING = 10.0;
export const PANEL_TAP_HOLE = 2.8; // an M3 bolt screwed straight into the plastic
export const PANEL_BOLT_IN = 3.5; // a bolt's centre from the wall its block is on
export const PANEL_BLOCK_DEPTH = 7.0; // how far a block stands in from its wall
export const PANEL_BLOCK_WIDTH = 9.0; // a block across its bolt, along the wall
export const PANEL_BLOCK_LENGTH = 8.0; // a block along its bolt
export const PANEL_FILLET = 3.0; // the fillets along the inside of the joints, each way

/** [low, high]: how far along a wall from each of its ends the first of the
bolts up through the floor into it is - clear of the corner bolts' blocks.
(A panel case's inside corners are square.) */
export function panelFloorInsets(kase, side) {
  const corner = SIDE_AXIS[side][0] === 0 ? PANEL_BLOCK_LENGTH + 1.0 : PANEL_BLOCK_DEPTH + 1.0;
  return [corner + PANEL_BLOCK_WIDTH / 2.0, corner + PANEL_BLOCK_WIDTH / 2.0];
}

/** [width, depth]: the least a panel case can be inside, for its bolts. */
export function panelMinSize(kase) {
  return [["front", "back"], ["left", "right"]].map((sides) => Math.max(...sides.map((side) => {
    const [lo, hi] = panelFloorInsets(kase, side);
    return lo + hi;
  })));
}

/** Height (case frame) of the retaining screws' axis. */
export function screwHeight(kase) {
  return joinHeight(kase) - NUT_TOP_MARGIN - NUT_ACROSS_FLATS / 2.0;
}

/** Half the width of the block holding a nut (along its wall). */
export function nutBlockHalfWidth() {
  return NUT_ACROSS_FLATS / 3 ** 0.5 + NUT_BLOCK_WALL;
}

// Clearance between a lid's skirt and the step in the base's walls it fits over.
export const FIT_GAP = 0.15;
// Room left between a recess (or a battery compartment) and the walls of the
// case it goes into, and anything that stands in from them above it.
export const PASS_CLEARANCE = 0.5;
// Room a fit_height case leaves above (or below) what stands inside it, and
// between things on its floor and things hanging from its lid.
export const HEIGHT_CLEARANCE = 1.0;

/** Height (case frame) of the top of the base's walls, where the lid's
sides meet them: the top of the case, or join_drop below it. Its skirt
wraps over the step below that. */
export function joinHeight(kase) {
  return kase.height - kase.join_drop;
}

// The least the base's walls may stand below the step for the lid's skirt.
export const MIN_BASE_WALL = 1.0;

/** How far down the base's walls are stepped for the lid's skirt. */
export function lidFitDepth(kase) {
  return isFrame(kase) ? 0.0 : kase.lid_height + FIT_GAP;
}

/** How far along each wall from the inside corner a Rounded or Bevelled
case's corner shaping reaches. */
export function insideCorner(kase) {
  if (kase.panels) return 0.0; // (square, for the panels to meet in)
  if (kase.style === "Rounded") return Math.max(0.0, kase.edge - kase.wall_thickness);
  if (kase.style === "Bevelled") return Math.max(0.0, kase.edge - (2.0 - 2 ** 0.5) * kase.wall_thickness);
  return 0.0;
}

/** The shape of a case's inside corner between its `xEnd` ("low": left,
"high": right) and `yEnd` ("low": front, "high": back) walls: null if it's
square, ["round", radius] or ["bevel", how far along each wall it starts]. */
export function insideCornerShape(kase, xEnd, yEnd) {
  if (kase.panels) return null; // (square, for the panels to meet in)
  if (kase.style === "MusicBox") return ["round", 5.0];
  const c = insideCorner(kase);
  if (c <= 0) return null;
  return kase.style === "Rounded" ? ["round", c] : ["bevel", c];
}

/** How far along a wall from an inside corner of `shape` something `v` out
from the other wall has to keep to clear it. */
export function cornerReach(shape, v) {
  if (!shape) return 0.0;
  const [kind, r] = shape;
  v = Math.max(0.0, v);
  if (kind === "bevel") return Math.max(0.0, r - v);
  return v >= r ? 0.0 : r - Math.sqrt(r * r - (r - v) * (r - v));
}

/** How far from both walls a square corner has to keep to clear an inside
corner of `shape`. */
export function cornerDiagonal(shape) {
  if (!shape) return 0.0;
  const [kind, r] = shape;
  return kind === "bevel" ? r / 2.0 : r * (1.0 - Math.SQRT1_2);
}

/** How thick a Rounded or Bevelled case is left across the edge between a
wall and the floor or the lid's plate. */
export function edgeWall(kase, endThickness) {
  const t = kase.wall_thickness, e = kase.edge;
  if (kase.style === "Rounded") {
    if (e <= Math.min(t, endThickness)) return Math.min(t, endThickness);
    const dx = Math.max(0.0, e - t), dz = Math.max(0.0, e - endThickness);
    return Math.min(t, endThickness, e - (dx * dx + dz * dz) ** 0.5);
  }
  if (kase.style === "Bevelled") return Math.min(t, endThickness, (t + endThickness - e) / 2 ** 0.5);
  return Math.min(t, endThickness);
}

/** [depth into the case, drop below the pivot] of a hinge's anchor block. */
export function anchorSize(kase, hinge) {
  const lt = kase.lid_thickness;
  const depth = Math.max(hinge.outer_radius, kase.wall_thickness + hinge.anchor);
  // (Down past the lid's skirt into the base's walls, below the join.)
  const belowLidTop = Math.max(Math.max(hinge.outer_radius, lt) + hinge.anchor, lt + kase.join_drop + lidFitDepth(kase));
  return [depth, belowLidTop + hinge.gap / 2.0];
}

/** The inside length of a case edge. */
export function edgeLength(kase, edge) {
  return edge === "back" || edge === "front" ? kase.width : kase.depth;
}

export function outerEdgeLength(kase, edge) {
  return edgeLength(kase, edge) + 2 * kase.wall_thickness;
}

/** Case-1 edge frame -> case-0 edge frame: shut and then swung open. */
export function hingeFoldMatrix(openAngle) {
  return geom.mul(geom.rotX(-openAngle), geom.rotY(180));
}

function argmaxFirst(values) {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}

function sameState(a, b) {
  return a.length === b.length && a.every((x, i) => x.length === b[i].length && x.every((v, j) =>
    Array.isArray(v) ? v.every((w, k) => w === b[i][j][k]) : v === b[i][j]));
}

// The printers Build's Bambu Studio project can be for (lib/bambu.js),
// the first the default.
export const PRINTERS = ["P1S", "H3C"];
// How many filaments each printer has (its AMS slots): as many of a design's
// palette's colours as it uses (lib/bambu.js's filamentCount, which a test checks).
export const PRINTER_SLOTS = { P1S: 4, H3C: 8 };
// How the Bambu Studio project gives decorations their colours, the first the
// default: "inlays", each colour a part of its own set in a pocket; "painted",
// each printed part one mesh with its decorations painted on its surface, as
// Bambu Studio's colour painting does (the slicer decides how deep they go).
export const COLOURINGS = ["inlays", "painted"];

/** A design's palette checked: {name, colours: ["#rrggbb"...]}, or null for none. */
export function checkPalette(palette) {
  if (palette === null || palette === undefined) return null;
  if (!isPlainObject(palette)) throw new DesignError("A design's palette is {name, colours}");
  const colours = Array.isArray(palette.colours) ? palette.colours : [];
  if (!colours.length) throw new DesignError("A design's palette needs at least one colour");
  return {
    name: String(palette.name ?? "").trim() || "Palette",
    colours: colours.map((c) => {
      const m = /^#?([0-9a-fA-F]{6})$/.exec(String(c ?? "").trim());
      if (!m) throw new DesignError(`Palette colour ${repr(c)} isn't a colour like #c03030`);
      return `#${m[1].toLowerCase()}`;
    }),
  };
}

export class Design {
  constructor({ name = "Untitled", cases = null, hinges = null, placements = null, printer = PRINTERS[0], palette = null,
    colouring = COLOURINGS[0] } = {}) {
    this.name = name;
    if (!PRINTERS.includes(printer)) throw new DesignError(`No printer ${repr(printer)} (known: ${PRINTERS.join(", ")})`);
    this.printer = printer;
    if (!COLOURINGS.includes(colouring)) throw new DesignError(`No colouring ${repr(colouring)} (known: ${COLOURINGS.join(", ")})`);
    this.colouring = colouring;
    // The filaments' colours it's printed in (lib/palettes.js), slot 1 first: {name, colours}, or null.
    this.palette = checkPalette(palette);
    this.cases = [...(cases || [])];
    this.hinges = [...(hinges || [])];
    this.placements = [...(placements || [])];
  }

  // -- persistence --

  to_dict() {
    // Devices and subassemblies are placed and handled identically, but the
    // file lists them separately.
    return {
      format: FORMAT, version: VERSION, name: this.name,
      // (Only written when it isn't the default.)
      ...(this.printer !== PRINTERS[0] ? { printer: this.printer } : {}),
      ...(this.colouring !== COLOURINGS[0] ? { colouring: this.colouring } : {}),
      ...(this.palette ? { palette: { name: this.palette.name, colours: [...this.palette.colours] } } : {}),
      cases: this.cases.map((c) => c.to_dict()),
      hinges: this.hinges.map((h) => h.to_dict()),
      devices: this.placements.filter((d) => d.kind === "device").map((d) => d.to_dict()),
      subassemblies: this.placements.filter((d) => d.kind === "subassembly").map((d) => d.to_dict()),
    };
  }

  static from_dict(d) {
    if (!isPlainObject(d)) throw new DesignError("Not a thingmaker design");
    if ((d.format ?? FORMAT) !== FORMAT) throw new DesignError(`Not a thingmaker design (format ${repr(d.format)})`);
    if ((d.version ?? VERSION) > VERSION) {
      throw new DesignError(`Design file version ${repr(d.version)} is newer than this thingmaker (${VERSION})`);
    }
    const placed = [];
    for (const [key, kind] of [["devices", "device"], ["subassemblies", "subassembly"]]) {
      for (const x of d[key] || []) {
        const spec = Placement.from_dict(x);
        if (spec.kind !== kind) {
          throw new DesignError(`${repr(spec.id)} is a ${spec.kind}, so it belongs in the design's ` +
            `${spec.kind === "device" ? "devices" : "subassemblies"} list, not ${key}`);
        }
        placed.push(spec);
      }
    }
    const design = new Design({
      name: d.name ?? "Untitled",
      printer: d.printer ?? PRINTERS[0],
      colouring: d.colouring ?? COLOURINGS[0],
      palette: d.palette ?? null,
      cases: (d.cases || []).map((c) => CaseSpec.from_dict(c)),
      hinges: (d.hinges || []).map((h) => HingeSpec.from_dict(h)),
      placements: placed,
    });
    design.check_references();
    design.relayout();
    return design;
  }

  /** The palette's colours its printer can print: the first as many as it has filaments ([] with no palette). */
  paletteColours() {
    return this.palette ? this.palette.colours.slice(0, PRINTER_SLOTS[this.printer]) : [];
  }

  static load(file) {
    let data;
    try {
      data = JSON.parse(files.readText(file));
    } catch (e) {
      if (e instanceof SyntaxError) throw new DesignError(`${file} isn't a JSON file: ${e.message}`);
      throw e;
    }
    return Design.from_dict(data);
  }

  /** The design file's text. */
  dumps() {
    return dumpDesign(this.to_dict());
  }

  save(file) {
    files.writeFile(file, this.dumps() + "\n");
  }

  copy() {
    return Design.from_dict(deepCopy(this.to_dict()));
  }

  // -- lookup --

  case(caseId) {
    const c = this.cases.find((x) => x.id === caseId);
    if (!c) throw new DesignError(`No case ${repr(caseId)}`);
    return c;
  }

  hinge(hingeId) {
    const h = this.hinges.find((x) => x.id === hingeId);
    if (!h) throw new DesignError(`No hinge ${repr(hingeId)}`);
    return h;
  }

  placement(placementId) {
    const p = this.placements.find((x) => x.id === placementId);
    if (!p) throw new DesignError(`No device or subassembly ${repr(placementId)}`);
    return p;
  }

  part_ids() {
    return this.cases.flatMap((c) => c.parts);
  }

  case_of_part(partId) {
    const c = this.cases.find((x) => x.parts.includes(partId));
    if (!c) throw new DesignError(`No part ${repr(partId)}`);
    return c;
  }

  _taken() {
    return new Set([...this.cases.map((c) => c.id), ...this.hinges.map((h) => h.id), ...this.placements.map((d) => d.id)]);
  }

  unique_id(prefix) {
    const taken = this._taken();
    let n = 1;
    while (taken.has(`${prefix}${n}`)) n += 1;
    return `${prefix}${n}`;
  }

  /** "case", "hinge" or "placement". */
  kind_of(itemId) {
    for (const [kind, items] of [["case", this.cases], ["hinge", this.hinges], ["placement", this.placements]]) {
      if (items.some((i) => i.id === itemId)) return kind;
    }
    throw new DesignError(`No case, hinge, device or subassembly ${repr(itemId)}`);
  }

  /** Rename a case, hinge or placement, updating everything that refers to it. */
  rename(old, name) {
    const next = String(name).trim();
    if (!next || next === old) return;
    if (this._taken().has(next)) throw new DesignError(`The id ${repr(next)} is already in use`);
    const kind = this.kind_of(old);
    if (kind === "case") {
      if (next.includes(".")) throw new DesignError("Case ids can't contain '.'");
      this.case(old).id = next;
      for (const h of this.hinges) h.cases = h.cases.map((c) => (c === old ? next : c));
      for (const d of this.placements) {
        if (d.case === old) d.case = next;
        if (d.connector_cut_targets && d.connector_cut_targets.length) {
          d.connector_cut_targets = d.connector_cut_targets.map((t) => (t.split(".")[0] === old ? next + t.slice(old.length) : t));
        }
      }
    } else if (kind === "hinge") {
      this.hinge(old).id = next;
    } else {
      this.placement(old).id = next;
    }
  }

  /** Remove a case (with its placements and hinges), hinge or placement. */
  remove(itemId) {
    const kind = this.kind_of(itemId);
    if (kind === "case") {
      const parts = new Set(this.case(itemId).parts);
      this.cases = this.cases.filter((c) => c.id !== itemId);
      this.hinges = this.hinges.filter((h) => !h.cases.includes(itemId));
      this.placements = this.placements.filter((d) => d.case !== itemId);
      for (const d of this.placements) {
        if (d.connector_cut_targets && d.connector_cut_targets.length) {
          d.connector_cut_targets = d.connector_cut_targets.filter((t) => !parts.has(t));
        }
      }
    } else if (kind === "hinge") {
      this.hinges = this.hinges.filter((h) => h.id !== itemId);
    } else {
      this.placements = this.placements.filter((d) => d.id !== itemId);
    }
  }

  check_references() {
    const ids = [...this.cases.map((c) => c.id), ...this.hinges.map((h) => h.id), ...this.placements.map((d) => d.id)];
    const dupes = sorted(new Set(ids.filter((i) => ids.indexOf(i) !== ids.lastIndexOf(i))));
    if (dupes.length) throw new DesignError(`Duplicate id(s): ${dupes.join(", ")}`);
    for (const c of this.cases) {
      if (!c.id || String(c.id).includes(".")) throw new DesignError(`Case id ${repr(c.id)} must be non-empty and contain no '.'`);
    }
    for (const h of this.hinges) for (const cid of h.cases) this.case(cid);
    for (const d of this.placements) {
      this.case(d.case);
      for (const partId of d.connector_cut_targets || []) this.case_of_part(partId);
    }
    this.case_matrices();
  }

  // -- placement --

  /** {case id: case frame -> world matrix}. Cases that aren't the second case
  of a hinge are placed by their own position and rotation (about Z); the
  rest are hung off their hinge. */
  case_matrices() {
    const placed = {};
    const drivenBy = new Map();
    for (const h of this.hinges) {
      if (drivenBy.has(h.cases[1])) throw new DesignError(`Case ${repr(h.cases[1])} is the second case of more than one hinge`);
      drivenBy.set(h.cases[1], h);
    }
    for (const c of this.cases) {
      if (!drivenBy.has(c.id)) placed[c.id] = geom.mul(geom.translate(...c.position), geom.rotZ(c.rotation));
    }
    let progress = true;
    while (progress && Object.keys(placed).length < this.cases.length) {
      progress = false;
      for (const [cid, h] of drivenBy) {
        if (cid in placed || !(h.cases[0] in placed)) continue;
        const a = this.case(h.cases[0]);
        const b = this.case(cid);
        const ea = edgeFrame(a, h.edge, h.gap);
        const eb = edgeFrame(b, h.edge, h.gap);
        placed[cid] = geom.mul(placed[a.id], ea, hingeFoldMatrix(h.open_angle), geom.inverseRigid(eb));
        progress = true;
      }
    }
    if (Object.keys(placed).length < this.cases.length) {
      throw new DesignError(`Hinges form a loop: ${sorted(this.cases.map((c) => c.id).filter((id) => !(id in placed))).join(", ")}`);
    }
    return placed;
  }

  /** Part frame -> world. */
  part_matrix(partId, caseMatrices = null) {
    const kase = this.case_of_part(partId);
    const cms = caseMatrices || this.case_matrices();
    return geom.mul(cms[kase.id], partInCaseMatrix(kase, partId));
  }

  placement_surface(spec) {
    return surface(this.case(spec.case), spec.surface, spec.mount);
  }

  /** Is this placement sunk into its surface? */
  recessed(spec, item = null) {
    return (item || spec.make()).recessed;
  }

  /** Recess frame -> the placement's frame at its surface (before
  _recess_drop()). */
  recess_frame(spec, item) {
    if (spec.mount === "outside") return geom.identity();
    const thickness = this.placement_surface(spec).thickness;
    return geom.mul(geom.translate(0, item.depth, -thickness), geom.rotX(180));
  }

  /** Device frame -> the placement's frame at its surface. A recessed
  device sits on its baseplate. */
  _recess_drop(spec, item) {
    if (!this.recessed(spec, item)) return geom.identity();
    if (spec.mount === "outside") return geom.translate(0, 0, item.recess_depth);
    return geom.translate(0, 0, -item.recess_depth);
  }

  /** [placement -> part matrix, placement -> world matrix, Surface]. */
  placement_matrices(spec, item = null, caseMatrices = null) {
    item = item || spec.make();
    const surf = this.placement_surface(spec);
    const place = geom.mul(geom.translate(spec.x, spec.y, 0), footprintMatrix(spec.rotation, item.width, item.depth),
      this._recess_drop(spec, item));
    const inPart = geom.mul(surf.part_matrix, place);
    const world = geom.mul(this.part_matrix(surf.part_id, caseMatrices), inPart);
    return [inPart, world, surf];
  }

  /** Placement -> case frame (of the case it's placed in). */
  placement_case_matrix(spec, item = null) {
    item = item || spec.make();
    const surf = this.placement_surface(spec);
    const place = geom.mul(geom.translate(spec.x, spec.y, 0), footprintMatrix(spec.rotation, item.width, item.depth),
      this._recess_drop(spec, item));
    return geom.mul(surf.case_matrix, place);
  }

  // -- editing helpers --

  /** Change some of a placement's parameters ({name: value}; a value equal to
  the default removes the override). The board stays where it was and the
  footprint grows or shrinks round it, and then the design is laid out
  again. */
  set_placement_params(placementId, updates) {
    const spec = this.placement(placementId);
    const allowed = catalogue.CATALOG[spec.type].all_params();
    const before = spec.make();
    for (const [name, value] of Object.entries(updates)) {
      if (!(name in allowed)) throw new DesignError(`${repr(placementId)} (${spec.type}) has no parameter ${repr(name)}`);
      const dflt = allowed[name][0];
      let same;
      if (typeof dflt === "string") same = value === dflt;
      else {
        if (typeof value !== "number" || Number.isNaN(value)) throw new DesignError(`${repr(placementId)}: ${name} must be a number`);
        same = Math.abs(value - dflt) < 1e-9;
      }
      if (same) delete spec.params[name];
      else spec.params[name] = value;
    }
    const after = spec.make();
    const boardCentre = (item) => {
      const core = item.board_frame();
      const place = geom.mul(geom.translate(spec.x, spec.y, 0), footprintMatrix(spec.rotation, item.width, item.depth));
      return geom.applyPoint(place, [core[0] + core[3] / 2.0, core[1] + core[4] / 2.0, 0]);
    };
    const b0 = boardCentre(before);
    const b1 = boardCentre(after);
    spec.x += b0[0] - b1[0];
    spec.y += b0[1] - b1[1];
    this.relayout();
  }

  /** Turn the gap between a placement and each side it's stuck to into that
  side's margin, keeping the device where it is. */
  take_up_stuck_gaps(placementId) {
    const spec = this.placement(placementId);
    if (!spec.stick.length) return;
    const kase = this.case(spec.case);
    const item = this._layout_items(kase).find((it) => it.spec === spec);
    const size = [kase.width, kase.depth, kase.height];
    const margins = spec.margins();
    const updates = {};
    for (const side of spec.stick) {
      const [axis, end] = SIDE_AXIS[side];
      const keep = item.keep[axis][end === "low" ? 0 : 1];
      const gap = end === "low" ? item.lo[axis] - keep : size[axis] - item.hi[axis] - keep;
      if (Math.abs(gap) > 1e-6) updates[`margin_${side}`] = roundHalfEven(Math.max(0.0, margins[side] + gap), 6);
    }
    if (Object.keys(updates).length) this.set_placement_params(placementId, updates);
  }

  // -- layout --

  _layout_items(kase) {
    const items = [];
    let obstacles = null;
    for (const spec of this.placements) {
      if (spec.case !== kase.id) continue;
      const item = spec.make();
      const surf = this.placement_surface(spec);
      const axes = [0, 1].map((col) => argmaxFirst([0, 1, 2].map((i) => Math.abs(surf.case_matrix[i][col]))));
      const b = new geom.Box3(0, 0, 0, item.width, item.depth, 0).transformedBounds(this.placement_case_matrix(spec, item));
      if (obstacles === null) obstacles = this.wall_obstacles(kase);
      items.push({
        spec, size: renderedSize(spec.rotation, item.width, item.depth), axes,
        lo: [b[0], b[2], b[4]], hi: [b[1], b[3], b[5]], group: `${spec.surface}|${spec.mount}`,
        keep: this._keep(spec, item, obstacles),
      });
      this._keep_off_corners(kase, items[items.length - 1], item);
    }
    this._keep_clear_up_walls(kase, items);
    return items;
  }

  /** In a case whose inside corners are rounded or bevelled, what's in it
  keeps far enough from the walls that its corners clear them. On the floor
  or the lid it could end up in any corner at its ends, so it keeps far
  enough from both walls; up a wall, it keeps far enough along the wall for
  how far out from it each of its bodies stands. */
  _keep_off_corners(kase, it, item) {
    const ends = ["low", "high"];
    const shape = (axis, end, otherEnd) => (axis === 0 ? insideCornerShape(kase, end, otherEnd) : insideCornerShape(kase, otherEnd, end));
    if (!ends.some((x) => ends.some((y) => insideCornerShape(kase, x, y)))) return;
    const size = [kase.width, kase.depth];
    const wall = WALLS.includes(it.spec.surface) ? SIDE_AXIS[it.spec.surface] : null;
    for (const b of this._cavity_bodies(it.spec, item)) {
      for (const axis of [0, 1]) {
        if (wall && wall[0] === axis) continue;
        ends.forEach((end, i) => {
          let need;
          if (wall) {
            const v = wall[1] === "low" ? b[2 * wall[0]] : size[wall[0]] - b[2 * wall[0] + 1];
            need = cornerReach(shape(axis, end, wall[1]), v);
          } else {
            // (Its distance in from its own edge along the other axis is the
            // least it can be from that wall: far enough in, it needs less.)
            const o = 1 - axis;
            need = Math.max(...ends.map((other, j) => {
              const s = shape(axis, end, other);
              const v = j === 0 ? b[2 * o] - it.lo[o] : it.hi[o] - b[2 * o + 1];
              return Math.min(cornerDiagonal(s), cornerReach(s, v));
            }));
          }
          const inset = i === 0 ? b[2 * axis] - it.lo[axis] : it.hi[axis] - b[2 * axis + 1];
          it.keep[axis][i] = Math.max(it.keep[axis][i], need - inset);
        });
      }
    }
  }

  /** In a case, things on its walls keep clear of what
  stands on its floor and hangs from its lid below and above them,
  HEIGHT_CLEARANCE away, and of what stands in from the walls at their top
  (the retaining screws' nut blocks, a hinge's rail), so they sit over or
  under it rather than the case growing round them or running into it. */
  _keep_clear_up_walls(kase, items) {
    const H = kase.height;
    const fixed = []; // [x bounds, y bounds, how far up from the floor, how far down from the lid, clearance]
    for (const it of items) {
      if (it.axes.includes(2)) continue;
      const lid = it.spec.surface === "top";
      for (const b of this._cavity_bodies(it.spec, it.spec.make())) {
        fixed.push([b[0], b[1], b[2], b[3], lid ? null : b[5], lid ? H - b[4] : null, HEIGHT_CLEARANCE]);
      }
    }
    for (const [, , b, kind] of this.wall_obstacle_bounds(kase)) {
      // (A panel case's corner bolt blocks are kept clear of along the walls - see _keep().)
      if (kind === "corner") continue;
      if (kind === "floor") fixed.push([b[0], b[1], b[2], b[3], b[5], null, PASS_CLEARANCE]);
      else fixed.push([b[0], b[1], b[2], b[3], null, H - b[4], PASS_CLEARANCE]);
    }
    // Up a wall, only things over or under each other keep together: the
    // rest are each centred in the height they have.
    const wall = items.filter((it) => it.axes.includes(2));
    const along = (it) => it.axes.find((k) => k !== 2);
    const parent = wall.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < wall.length; i++) {
      for (let j = 0; j < i; j++) {
        const [a, b] = [wall[i], wall[j]];
        const k = along(a);
        if (a.group === b.group && a.lo[k] < b.hi[k] - 1e-6 && b.lo[k] < a.hi[k] - 1e-6) parent[find(i)] = find(j);
      }
    }
    wall.forEach((it, i) => {
      it.heightGroup = `${it.group}|${find(i)}`;
    });
    if (!fixed.length) return;
    const eps = 1e-6;
    for (const it of items) {
      if (!it.axes.includes(2)) continue;
      for (const b of this._cavity_bodies(it.spec, it.spec.make())) {
        for (const [x0, x1, y0, y1, up, down, c] of fixed) {
          if (b[1] <= x0 + eps || x1 <= b[0] + eps || b[3] <= y0 + eps || y1 <= b[2] + eps) continue;
          if (up !== null) it.keep[2][0] = Math.max(it.keep[2][0], up + c - (b[4] - it.lo[2]));
          if (down !== null) it.keep[2][1] = Math.max(it.keep[2][1], down + c - (it.hi[2] - b[5]));
        }
      }
    }
  }

  /** The centred groups along `axis`: for each surface (and mount), its
  placements not stuck along this axis, and how far in from each end the
  placements stuck to that end reach. */
  static _groups(items, axis) {
    const lowSide = Object.keys(SIDE_AXIS).find((s) => SIDE_AXIS[s][0] === axis && SIDE_AXIS[s][1] === "low");
    const highSide = OPPOSITE_SIDE[lowSide];
    const spanning = items.filter((it) => it.axes.includes(axis));
    const groups = new Map();
    for (const it of spanning) {
      if (!it.spec.stick.includes(lowSide) && !it.spec.stick.includes(highSide)) {
        const key = groupKey(it, axis);
        if (!groups.has(key)) groups.set(key, { lo: Infinity, hi: -Infinity, members: [], low: 0.0, high: 0.0 });
        const g = groups.get(key);
        g.lo = Math.min(g.lo, it.lo[axis]);
        g.hi = Math.max(g.hi, it.hi[axis]);
        g.members.push(it);
        g.low = Math.max(g.low, it.keep[axis][0]);
        g.high = Math.max(g.high, it.keep[axis][1]);
      }
    }
    const eps = 1e-6;
    for (const it of spanning) {
      const g = groups.get(groupKey(it, axis));
      const stuckLow = it.spec.stick.includes(lowSide);
      const stuckHigh = it.spec.stick.includes(highSide);
      if (!g || !(stuckLow || stuckHigh)) continue;
      const other = it.axes.find((k) => k !== axis);
      if (!g.members.some((m) => it.lo[other] < m.hi[other] - eps && m.lo[other] < it.hi[other] - eps)) continue;
      const size = it.hi[axis] - it.lo[axis] + it.keep[axis][stuckLow ? 0 : 1];
      const key = stuckLow ? "low" : "high";
      g[key] = Math.max(g[key], size);
    }
    return groups;
  }

  /** For each item spanning `axis`, [alpha, beta] such that its new low edge
  along the axis is alpha + beta * S for a case S long. */
  static _anchors(items, axis) {
    const lowSide = Object.keys(SIDE_AXIS).find((s) => SIDE_AXIS[s][0] === axis && SIDE_AXIS[s][1] === "low");
    const highSide = OPPOSITE_SIDE[lowSide];
    const spanning = items.filter((it) => it.axes.includes(axis));
    const anchors = {};
    if (!spanning.length) return anchors;
    const groups = Design._groups(items, axis);
    for (const it of spanning) {
      const lo = it.lo[axis], hi = it.hi[axis];
      const size = hi - lo;
      const [keepLow, keepHigh] = it.keep[axis];
      if (it.spec.stick.includes(lowSide)) anchors[it.spec.id] = [keepLow, 0.0];
      else if (it.spec.stick.includes(highSide)) anchors[it.spec.id] = [-size - keepHigh, 1.0];
      else {
        const g = groups.get(groupKey(it, axis));
        anchors[it.spec.id] = [(lo - g.lo) - (g.hi - g.lo) / 2.0 + (g.low - g.high) / 2.0, 0.5];
      }
    }
    return anchors;
  }

  /** The smallest S that keeps every placement spanning `axis` inside the
  case and keeps placements on the same surface that are currently apart
  along this axis from overlapping. */
  static _required_size(items, axis, anchors) {
    let need = 0.0;
    for (const g of Design._groups(items, axis).values()) need = Math.max(need, g.low + (g.hi - g.lo) + g.high);
    const spanning = items.filter((it) => it.spec.id in anchors);
    for (const it of spanning) {
      const [alpha, beta] = anchors[it.spec.id];
      const size = it.hi[axis] - it.lo[axis];
      need = Math.max(need, it.keep[axis][0] + size + it.keep[axis][1]);
      if (beta > 0) need = Math.max(need, -alpha / beta);
      if (beta < 1) need = Math.max(need, (alpha + size) / (1.0 - beta));
    }
    const eps = 1e-6;
    for (const a of spanning) {
      for (const b of spanning) {
        if (a === b || groupKey(a, axis) !== groupKey(b, axis) || a.hi[axis] > b.lo[axis] + eps) continue;
        const other = a.axes.find((k) => k !== axis);
        if (a.hi[other] <= b.lo[other] + eps || b.hi[other] <= a.lo[other] + eps) continue;
        const [aa, ab] = anchors[a.spec.id];
        const [ba, bb] = anchors[b.spec.id];
        const sizeA = a.hi[axis] - a.lo[axis];
        if (ab - bb < 0) need = Math.max(need, (ba - aa - sizeA) / (ab - bb));
      }
    }
    return need;
  }

  /** Lay every case and placement out again after a change. */
  relayout() {
    this._separate_overlaps();
    for (let i = 0; i < 4; i++) {
      const before = this._layout_state();
      this._relayout_once();
      if (sameState(this._layout_state(), before)) break;
    }
  }

  /** Move placements that overlap another on the same side of the same
surface (one just added on top of another, or dragged onto it) apart, so
layout then keeps them apart. Each pair is parted along the surface's
direction that leaves the case to grow least (counting the room they keep
clear at its ends - over a battery compartment, say) - or, if neither does,
the one they overlap least in - by moving the one that isn't stuck that
way (the later one, if neither is). */
  _separate_overlaps() {
    const eps = 1e-6;
    for (let round = 0; round < 8; round++) {
      let moved = false;
      for (const kase of this.cases) {
        const specs = this.placements.filter((p) => p.case === kase.id);
        const items = new Map(this._layout_items(kase).map((it) => [it.spec, it]));
        const boxes = specs.map((spec) => {
          const item = spec.make();
          const [w, d] = renderedSize(spec.rotation, item.width, item.depth);
          return { spec, lo: [spec.x, spec.y], hi: [spec.x + w, spec.y + d], size: [w, d] };
        });
        for (let j = 1; j < boxes.length; j++) {
          for (let i = 0; i < j; i++) {
            const a = boxes[i];
            const b = boxes[j];
            if (a.spec.surface !== b.spec.surface || a.spec.mount !== b.spec.mount) continue;
            const overlap = [0, 1].map((k) => Math.min(a.hi[k], b.hi[k]) - Math.max(a.lo[k], b.lo[k]));
            if (overlap[0] <= eps || overlap[1] <= eps) continue;
            const surf = this.placement_surface(b.spec);
            const room = [surf.width, surf.height];
            const sides = surfaceSides(b.spec.surface, b.spec.mount);
            const stuck = (box, k) => box.spec.stick.some((side) => sides[side] && sides[side][0] === "uv"[k]);
            const choices = [0, 1].filter((k) => !(stuck(a, k) && stuck(b, k)));
            if (!choices.length) continue;
            const growth = (k) => {
              const axis = items.get(b.spec).axes[k];
              const [ka, kb] = [items.get(a.spec).keep[axis], items.get(b.spec).keep[axis]];
              return Math.max(0.0, Math.max(ka[0], kb[0]) + a.size[k] + b.size[k] + Math.max(ka[1], kb[1]) - room[k]);
            };
            const k = choices.sort((p, q) => growth(p) - growth(q) || overlap[p] - overlap[q])[0];
            const [mover, other] = stuck(b, k) ? [a, b] : [b, a];
            const ahead = (mover.lo[k] + mover.hi[k]) / 2.0 >= (other.lo[k] + other.hi[k]) / 2.0 - eps;
            const shift = ahead ? other.hi[k] - mover.lo[k] : other.lo[k] - mover.hi[k];
            const key = "xy"[k];
            mover.spec[key] = roundHalfEven(mover.spec[key] + shift, 6);
            mover.lo[k] += shift;
            mover.hi[k] += shift;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  }

  _layout_state() {
    return [...this.cases.map((c) => [c.width, c.depth, c.height, [...c.position]]), ...this.placements.map((p) => [p.x, p.y])];
  }

  /** Bounds (case frame) of what a placement puts inside its case's cavity,
  for its height: its body, less what its connectors cut as drawn, or (on
  the floor) facing up - a screen, through the lid - let out of it. A
  connector on an edge goes out through a wall but stays as high inside;
  "up" from the lid or a wall is into the case. And what it puts inside
  from outside; its recess. */
  _cavity_bodies(spec, item) {
    const surf = this.placement_surface(spec);
    const toCase = this.placement_case_matrix(spec, item);
    const out = [];
    if (spec.mount === "inside") {
      const leaving = spec.surface === "bottom" ? ["up", "mesh"] : ["mesh"];
      const cutBoxes = this.enabled_connector_cuts(spec, item)
        .filter((cc) => leaving.includes(item.CONNECTORS_TABLE[cc.name]?.faces ?? "mesh")).flatMap((cc) => cc.boxes);
      for (const box of item.body_boxes()) if (!cutBoxes.some((cb) => contains(cb, box))) out.push(box.transformedBounds(toCase));
    } else {
      out.push(...item.inside_boxes(surf.thickness).map((b) => b.transformedBounds(toCase)));
    }
    if (this.recessed(spec, item)) {
      const inRecess = geom.mul(geom.inverseRigid(this.recess_frame(spec, item)), this._recess_drop(spec, item));
      out.push(item.recess_box(surf.thickness).transformedBounds(geom.mul(toCase, geom.inverseRigid(inRecess))));
    }
    return out;
  }

  /** The inside height a fit_height case needs (0 if nothing in it needs
  any): room for what's on its walls (laid out as width and depth are), for
  what stands on its floor and hangs from its lid, HEIGHT_CLEARANCE clear of
  them, and for anything on the floor to clear anything above it on the lid
  or a wall. Everything's height is a + k * H for a case H high: k is 0 for
  the floor, 1 for the lid, and its anchor's for a wall. */
  _fit_height(kase, items, anchors) {
    return this._fit_heights(kase, items, anchors)[0];
  }

  /** [_fit_height(), the height that puts the lid's outside where what goes
  up through it (a device that's THROUGH_LID, on the floor) wants it - its
  face level with it, or its glass lying on it - or null]. */
  _fit_heights(kase, items, anchors) {
    let flush = null;
    let need = Design._required_size(items, 2, anchors);
    if (kase.panels) need = Math.max(need, this._panel_min_height(kase));
    const H = kase.height;
    const bodies = [];
    for (const it of items) {
      const spec = it.spec;
      let k = 0.0;
      let offset = 0.0;
      if (it.axes.includes(2)) [offset, k] = [anchors[spec.id][0] - it.lo[2], anchors[spec.id][1]];
      else if (spec.surface === "top") [offset, k] = [-H, 1.0];
      const item = spec.make();
      // (Through the lid: the lid's outside where it wants it.)
      const through = item.THROUGH_LID && !it.axes.includes(2) && spec.surface === "bottom" && spec.mount === "inside";
      if (through) flush = Math.max(flush ?? 0.0, item.lid_top() - kase.lid_thickness);
      for (const b of this._cavity_bodies(spec, item)) {
        bodies.push({ id: spec.id, k, lo: b[4] + offset, hi: b[5] + offset, x: [b[0], b[1]], y: [b[2], b[3]], wall: it.axes.includes(2),
          through });
      }
    }
    const c = HEIGHT_CLEARANCE;
    for (const b of bodies) {
      if (b.wall || b.through) continue; // (its margins keep it clear of the floor and lid; or it goes up through the lid)
      if (b.k < 1) need = Math.max(need, (b.hi + c) / (1.0 - b.k));
      if (b.k > 0) need = Math.max(need, (c - b.lo) / b.k);
    }
    const eps = 1e-6;
    for (const a of bodies) {
      for (const b of bodies) {
        if (a.id === b.id || a.k >= b.k) continue;
        if (a.x[1] <= b.x[0] + eps || b.x[1] <= a.x[0] + eps || a.y[1] <= b.y[0] + eps || b.y[1] <= a.y[0] + eps) continue;
        need = Math.max(need, (a.hi + c - b.lo) / (b.k - a.k));
      }
    }
    return [need, flush];
  }

  _relayout_once() {
    const layouts = {};
    // Every case gets the width and depth the largest needs - but a picture
    // frame, a case sized by hand, or a Round or Oval one, which is its own size.
    const needs = {};
    const group = (kase) => (isFrame(kase) ? `frame ${kase.id}` : kase.own_size || isCurved(kase) ? `own ${kase.id}` : "cases");
    for (const kase of this.cases) {
      if (!needs[group(kase)]) needs[group(kase)] = [0.0, 0.0];
      const need = needs[group(kase)];
      const items = this._layout_items(kase);
      const old = [kase.width, kase.depth, kase.height];
      const anchors = [0, 1, 2].map((axis) => Design._anchors(items, axis));
      // A fit_height case's height is worked out; any other's is the one it
      // was given, grown if what's in it doesn't fit.
      // (Something through the lid, its face level with it or its glass on it, makes it exactly that high.)
      const [needed, flush] = this._fit_heights(kase, items, anchors[2]);
      const fit = flush !== null ? flush : kase.fit_height ? needed : needed > kase.height + 1e-6 ? needed : 0.0;
      layouts[kase.id] = [items, old, anchors, fit];
      const panelMin = kase.panels ? panelMinSize(kase) : [0.0, 0.0];
      // (A Round or Oval case's minimums are across its curve: its rectangle's are a root 2 smaller. A Round one's
      // is its diameter, both ways.)
      const minimums = !isCurved(kase) ? [Math.max(kase.min_width, panelMin[0]), Math.max(kase.min_depth, panelMin[1])]
        : kase.style === "Round" ? [kase.min_width / Math.SQRT2, kase.min_width / Math.SQRT2]
        : [kase.min_width / Math.SQRT2, kase.min_depth / Math.SQRT2];
      for (const [axis, minimum] of [[0, minimums[0]], [1, minimums[1]]]) {
        need[axis] = Math.max(need[axis], minimum, Design._required_size(items, axis, anchors[axis]));
      }
    }
    for (const kase of this.cases) {
      const need = needs[group(kase)];
      const [items, old, anchors, fit] = layouts[kase.id];
      // (A fitted height goes up to the next tenth of a millimetre.)
      const next = [need[0] > 0 ? need[0] : old[0], need[1] > 0 ? need[1] : old[1], fit > 0 ? Math.ceil(fit * 10 - 1e-6) / 10 : old[2]];
      kase.width = roundHalfEven(next[0], 6);
      kase.depth = roundHalfEven(next[1], 6);
      kase.height = next[2];
      for (const it of items) {
        const spec = it.spec;
        const centre = [0, 1, 2].map((k) => (it.lo[k] + it.hi[k]) / 2.0);
        for (const axis of it.axes) {
          const [alpha, beta] = anchors[axis][spec.id];
          centre[axis] = alpha + beta * next[axis] + (it.hi[axis] - it.lo[axis]) / 2.0;
        }
        const [u, v] = geom.applyPoint(geom.inverseRigid(this.placement_surface(spec).case_matrix), centre);
        const [w, d] = it.size;
        spec.x = roundHalfEven(u - w / 2.0, 6);
        spec.y = roundHalfEven(v - d / 2.0, 6);
      }
      if (!this.hinges.some((h) => h.cases[1] === kase.id)) {
        const grow = [(next[0] - old[0]) / 2.0, (next[1] - old[1]) / 2.0, 0.0];
        const shift = geom.applyVector(geom.rotZ(kase.rotation), grow);
        kase.position = [0, 1, 2].map((i) => roundHalfEven(kase.position[i] - shift[i], 6));
      }
    }
  }

  enabled_connector_cuts(spec, item = null) {
    item = item || spec.make();
    // (In a Round or Oval case, the wall can be well out from the rectangle what's in it is laid out in: an opening
    // reaches right across, to be sure of getting through it.)
    const kase = this.cases.find((c) => c.id === spec.case);
    if (kase && isCurved(kase)) {
      const across = Math.max(...curvedSize(kase)) + 2 * kase.wall_thickness;
      if (!(item.connectorReach >= across)) item.connectorReach = across;
    }
    return item.connector_cuts().filter((cc) => spec.connector_cuts[cc.name] ?? !cc.off);
  }

  connector_cut_targets(spec) {
    if (spec.connector_cut_targets === null) return [...this.case(spec.case).parts];
    return [...spec.connector_cut_targets];
  }

  /** [[world matrix, length]] - enough to draw the hinge's barrel: cylinders
  along each matrix's X axis, centred on its origin. Two of them, either
  side of a cable gap. */
  hinge_barrel(hinge, caseMatrices = null) {
    const cms = caseMatrices || this.case_matrices();
    const a = this.case(hinge.cases[0]);
    const frame = geom.mul(cms[a.id], edgeFrame(a, hinge.edge, hinge.gap));
    const length = this.hinge_length(hinge);
    if (!hinge.cable_gap) return [[frame, length]];
    const half = (length - hinge.cable_gap) / 2.0;
    const offset = (hinge.cable_gap + half) / 2.0;
    return [[geom.mul(frame, geom.translate(-offset, 0, 0)), half], [geom.mul(frame, geom.translate(offset, 0, 0)), half]];
  }

  /** [[world matrix of a case's edge frame, Box3 in that frame]] - the block
  along each case's back top edge that carries its knuckles. */
  hinge_rails(hinge, caseMatrices = null) {
    const cms = caseMatrices || this.case_matrices();
    const length = this.hinge_length(hinge);
    return hinge.cases.map((caseId) => {
      const kase = this.case(caseId);
      const [depth, drop] = anchorSize(kase, hinge);
      const frame = geom.mul(cms[caseId], edgeFrame(kase, hinge.edge, hinge.gap));
      return [frame, new geom.Box3(-length / 2.0, -depth, -drop, length, depth, drop, "hinge rail")];
    });
  }

  /** Where a case's retaining screws go: a frame for each, its origin on the
  inside face of the base's wall at the screw, X pointing into the case
  along the screw, Z up (case frame). */
  case_screw_frames(kase) {
    if (!SCREW_STYLES.includes(kase.style) || kase.snap_fit) return [];
    const rails = {};
    for (const h of this.hinges) if (h.cases.includes(kase.id)) rails[h.edge] = anchorSize(kase, h)[0];
    const half = nutBlockHalfWidth();
    // Clear of the curve or bevel in each inside corner, too.
    let corner = SCREW_INSET;
    if (EDGE_STYLES.includes(kase.style)) corner = Math.max(SCREW_INSET, insideCorner(kase) + half + 0.5);
    const inset = (edge) => {
      if (!(edge in rails)) return corner;
      return Math.max(corner, rails[edge] - kase.wall_thickness + half + 0.5);
    };
    const W = kase.width, D = kase.depth;
    const frames = [];
    if (!("left" in rails || "right" in rails)) {
      for (const y of [inset("front"), D - inset("back")]) {
        frames.push(geom.fromAxes([1, 0, 0], [0, 1, 0], [0, 0, 1], [0.0, y, 0.0]));
        frames.push(geom.fromAxes([-1, 0, 0], [0, -1, 0], [0, 0, 1], [W, y, 0.0]));
      }
    } else if (!("front" in rails || "back" in rails)) {
      for (const x of [inset("left"), W - inset("right")]) {
        frames.push(geom.fromAxes([0, 1, 0], [-1, 0, 0], [0, 0, 1], [x, 0.0, 0.0]));
        frames.push(geom.fromAxes([0, -1, 0], [1, 0, 0], [0, 0, 1], [x, D, 0.0]));
      }
    }
    return frames;
  }

  /** What stands in from a case's walls inside it: [[side, reach, bottom,
  top, start, end along the wall, what it is, kind]] (case frame). kind is
  undefined for what's at the top of the walls (the hinge rails and the
  retaining screws' nut blocks), which only what's put in from the top has
  to pass; a panel case's bolt blocks, which everything keeps clear of, are
  "floor" (along the bottom of the walls) and "corner" (up the corners). */
  wall_obstacles(kase) {
    const out = this._top_obstacles(kase);
    if (!kase.panels) return out;
    const size = [kase.width, kase.depth];
    for (const side of WALLS) {
      out.push([side, PANEL_FILLET, 0.0, PANEL_FILLET, 0.0, size[1 - SIDE_AXIS[side][0]], `the ${side} panel's fillet`, "floor"]);
    }
    const bolts = this.panel_bolts(kase);
    for (const b of bolts.filter((x) => x.kind === "floor")) {
      const along = 1 - SIDE_AXIS[b.side][0];
      out.push([b.side, PANEL_BLOCK_DEPTH, b.box[4], b.box[5], b.box[2 * along], b.box[2 * along + 1],
        `the ${b.side} panel's floor bolt blocks`, "floor"]);
    }
    for (const side of ["left", "right"]) {
      for (const end of ["front", "back"]) {
        const these = bolts.filter((x) => x.kind === "corner" && x.side === side && x.end === end);
        if (!these.length) continue;
        out.push([side, PANEL_BLOCK_DEPTH, Math.min(...these.map((x) => x.box[4])), Math.max(...these.map((x) => x.box[5])),
          these[0].box[2], these[0].box[3], `the ${side} panel's ${end} corner bolt blocks`, "corner"]);
      }
    }
    return out;
  }

  /** How high a panel case's corner bolts go: [lowest, highest] - below the
  step for the lid's skirt, and below what's at the top of the walls. */
  _panel_corner_span(kase) {
    const top = Math.min(joinHeight(kase) - lidFitDepth(kase), ...this._top_obstacles(kase).map((o) => o[2])) - 1.0;
    return [PANEL_BLOCK_WIDTH / 2.0, top - PANEL_BLOCK_WIDTH / 2.0];
  }

  /** How high the fillets up a panel case's corners go: as high as the
  corner bolts can. */
  panel_fillet_top(kase) {
    return this._panel_corner_span(kase)[1] + PANEL_BLOCK_WIDTH / 2.0;
  }

  /** The least inside height a panel case needs for its corner bolts. */
  _panel_min_height(kase) {
    const [lowest, highest] = this._panel_corner_span(kase);
    return kase.height + Math.max(0.0, lowest - highest);
  }

  /** The bolts holding a panel case's floor and walls together (case
  frame): [{kind, side, end, head, end_at, dir, through, block, box}]. kind
  is "floor" for a bolt up through the floor into a block at the bottom of
  wall `side`, "corner" for one through the front or back wall (`end`) into
  a block at that end of the left or right wall (`side`). head is where it
  goes into the outside of the case, end_at the far end of its block and
  dir the way it goes; through is the part it passes through, block the
  part its block is on, box the block's bounds. */
  panel_bolts(kase) {
    if (!kase.panels) return [];
    const W = kase.width, D = kase.depth, t = kase.wall_thickness;
    const size = [W, D];
    const BD = PANEL_BLOCK_DEPTH, BW = PANEL_BLOCK_WIDTH, BL = PANEL_BLOCK_LENGTH, e = PANEL_BOLT_IN;
    // Evenly from lo to hi, no further apart than the spacing.
    const spread = (lo, hi) => {
      if (hi - lo < 1e-6) return [(lo + hi) / 2.0];
      const n = Math.ceil((hi - lo) / kase.panel_bolt_spacing - 1e-9) + 1;
      return Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));
    };
    const out = [];
    for (const side of WALLS) {
      const [axis, lowHigh] = SIDE_AXIS[side];
      const along = 1 - axis;
      const [lo, hi] = panelFloorInsets(kase, side);
      for (const p of spread(lo, size[along] - hi)) {
        const at = [0.0, 0.0, 0.0];
        at[along] = p;
        at[axis] = lowHigh === "low" ? e : size[axis] - e;
        const box = [0.0, 0.0, 0.0, 0.0, 0.0, BL];
        [box[2 * along], box[2 * along + 1]] = [p - BW / 2.0, p + BW / 2.0];
        [box[2 * axis], box[2 * axis + 1]] = lowHigh === "low" ? [0.0, BD] : [size[axis] - BD, size[axis]];
        out.push({ kind: "floor", side, end: null, head: [at[0], at[1], -kase.base_thickness], end_at: [at[0], at[1], BL],
          dir: [0, 0, 1], through: kase.floor_part, block: kase.wall_part(side), box });
      }
    }
    const [lowest, highest] = this._panel_corner_span(kase);
    for (const side of ["left", "right"]) {
      const x = side === "left" ? e : W - e;
      const [x0, x1] = side === "left" ? [0.0, BD] : [W - BD, W];
      for (const end of ["front", "back"]) {
        const front = end === "front";
        const [y0, y1] = front ? [0.0, BL] : [D - BL, D];
        for (const z of spread(lowest, Math.max(lowest, highest))) {
          out.push({ kind: "corner", side, end, head: [x, front ? -t : D + t, z], end_at: [x, front ? y1 : y0, z],
            dir: [0, front ? 1 : -1, 0], through: kase.wall_part(end), block: kase.wall_part(side),
            box: [x0, x1, y0, y1, z - BW / 2.0, z + BW / 2.0] });
        }
      }
    }
    return out;
  }

  /** What stands in from the top of a case's walls (see wall_obstacles()). */
  _top_obstacles(kase) {
    const out = [];
    const size = [kase.width, kase.depth];
    for (const h of this.hinges) {
      if (!h.cases.includes(kase.id) || this.hinge_length(h) < MIN_HINGE_LENGTH) continue;
      const [depth, drop] = anchorSize(kase, h);
      const length = this.hinge_length(h);
      const b = new geom.Box3(-length / 2.0, -depth, -drop - depth, length, depth, drop + depth).transformedBounds(
        edgeFrame(kase, h.edge, h.gap));
      const [axis, end] = SIDE_AXIS[h.edge];
      const reach = end === "low" ? b[2 * axis + 1] : size[axis] - b[2 * axis];
      const along = 1 - axis;
      out.push([h.edge, reach, b[4], b[5], b[2 * along], b[2 * along + 1], `the ${h.edge} hinge rail`]);
    }
    for (const frame of kase.screw_nuts ? this.case_screw_frames(kase) : []) {
      const [dx, dy] = geom.applyVector(frame, [1, 0, 0]);
      const side = Math.abs(dx) > 0.5 ? (dx > 0 ? "left" : "right") : dy > 0 ? "front" : "back";
      const bottom = screwHeight(kase) - NUT_ACROSS_FLATS / 2.0 - NUT_BLOCK_WALL - NUT_THICKNESS - 0.2;
      const at = Math.abs(dx) > 0.5 ? frame[1][3] : frame[0][3];
      const half = nutBlockHalfWidth();
      out.push([side, NUT_THICKNESS, bottom, joinHeight(kase), at - half, at + half, `the ${side} retaining screws' nut blocks`]);
    }
    return out;
  }

  /** wall_obstacles() as [[side, what it is, bounds in the case frame, kind]]. */
  wall_obstacle_bounds(kase) {
    const size = [kase.width, kase.depth];
    return this.wall_obstacles(kase).map(([side, reach, bottom, top, start, end, what, kind]) => {
      const [axis, lowHigh] = SIDE_AXIS[side];
      const lo = [0.0, 0.0, bottom];
      const hi = [0.0, 0.0, top];
      [lo[axis], hi[axis]] = lowHigh === "low" ? [0.0, reach] : [size[axis] - reach, size[axis]];
      [lo[1 - axis], hi[1 - axis]] = [start, end];
      return [side, what, [lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]], kind];
    });
  }

  /** Bounds (case frame) of what a placement puts inside its case besides the
  device itself: a recess's well, pillars and baseplate, or a battery
  compartment. */
  inside_bounds(spec, item = null) {
    item = item || spec.make();
    const surf = this.placement_surface(spec);
    const toCase = this.placement_case_matrix(spec, item);
    const out = item.inside_boxes(surf.thickness).map((b) => b.transformedBounds(toCase));
    if (this.recessed(spec, item)) {
      const inRecess = geom.mul(geom.inverseRigid(this.recess_frame(spec, item)), this._recess_drop(spec, item));
      const atSurface = geom.mul(toCase, geom.inverseRigid(inRecess));
      out.push(item.recess_box(surf.thickness).transformedBounds(atSurface));
    }
    return out;
  }

  /** How far a placement keeps from each side of its case (case axes: [[low,
  high] x 3]) so what it puts inside the case can go in from the top past
  the obstacles on the walls - and so what cuts through a wall stays below
  the step at its top that the lid's skirt fits over. */
  _keep(spec, item, obstacles) {
    const keep = [[0.0, 0.0], [0.0, 0.0], [0.0, 0.0]];
    const kase = this.case(spec.case);
    const surf = this.placement_surface(spec);
    // (On a wall, it's in the base's wall, so below the join with the lid.)
    if (WALLS.includes(spec.surface)) keep[2][1] = kase.join_drop + (item.CUTS_THROUGH ? lidFitDepth(kase) : 0.0);
    // Up a panel case's wall, along it clear of the corner bolts' blocks on that wall.
    if (WALLS.includes(spec.surface)) {
      const along = 1 - SIDE_AXIS[spec.surface][0];
      for (const [side, , , , start, end, , kind] of obstacles) {
        if (kind !== "corner" || side !== spec.surface) continue;
        if (start <= 1e-6) keep[along][0] = Math.max(keep[along][0], end + PASS_CLEARANCE);
        else keep[along][1] = Math.max(keep[along][1], [kase.width, kase.depth][along] - start + PASS_CLEARANCE);
      }
    }
    // What's put in from the top passes everything on the walls; anything
    // else keeps clear of a panel case's bolt blocks.
    const fromTop = surf.part_id === kase.lid_part || item.fitted_from_inside();
    if (!fromTop) {
      obstacles = obstacles.filter((o) => o[7] && o[0] !== spec.surface);
      if (!obstacles.length) return keep;
    }
    const inside = fromTop ? this.inside_bounds(spec, item) : this._cavity_bodies(spec, item);
    if (!inside.length) return keep;
    if (fromTop) {
      keep[0] = [PASS_CLEARANCE, PASS_CLEARANCE];
      keep[1] = [PASS_CLEARANCE, PASS_CLEARANCE];
    }
    const bottom = Math.min(...inside.map((b) => b[4]));
    // (Measured from its footprint, which what's in it can reach out past -
    // a connector over the edge of its board, say.)
    const foot = new geom.Box3(0, 0, 0, item.width, item.depth, 0).transformedBounds(this.placement_case_matrix(spec, item));
    for (const [side, reach, , top, start, endAlong] of obstacles) {
      if (top <= bottom + 1e-6) continue;
      const [axis, end] = SIDE_AXIS[side];
      const along = 1 - axis;
      const lo = Math.min(...inside.map((b) => b[2 * along]));
      const hi = Math.max(...inside.map((b) => b[2 * along + 1]));
      if (hi <= start - PASS_CLEARANCE + 1e-6 || lo >= endAlong + PASS_CLEARANCE - 1e-6) continue;
      const i = end === "low" ? 0 : 1;
      let past = 0.0;
      if (!fromTop) {
        past = end === "low" ? foot[2 * axis] - Math.min(...inside.map((b) => b[2 * axis]))
          : Math.max(...inside.map((b) => b[2 * axis + 1])) - foot[2 * axis + 1];
      }
      keep[axis][i] = Math.max(keep[axis][i], reach + PASS_CLEARANCE + past);
    }
    return keep;
  }

  /** The outside edge of the hinge's first case, less its margin at each end. */
  hinge_length(hinge) {
    return outerEdgeLength(this.case(hinge.cases[0]), hinge.edge) - 2 * hinge.margin;
  }

  /** Surface frame -> world. */
  surface_world_matrix(caseId, name, mount, caseMatrices = null) {
    const cms = caseMatrices || this.case_matrices();
    return geom.mul(cms[caseId], surface(this.case(caseId), name, mount).case_matrix);
  }

  /** The surface a clicked world point lies on, judged by position and by
  which way the clicked face points: [case id, surface, mount, [u, v]] or
  null. */
  surface_at(point, normal, tolerance = 0.75, caseMatrices = null) {
    const cms = caseMatrices || this.case_matrices();
    let best = null;
    for (const kase of this.cases) {
      for (const name of SURFACES) {
        for (const mount of MOUNTS) {
          const s = surface(kase, name, mount);
          const inv = geom.inverseRigid(geom.mul(cms[kase.id], s.case_matrix));
          const p = geom.applyPoint(inv, point);
          const n = geom.applyVector(inv, normal);
          if (Math.abs(p[2]) <= tolerance && n[2] > 0.5 && p[0] >= -tolerance && p[0] <= s.width + tolerance &&
            p[1] >= -tolerance && p[1] <= s.height + tolerance) {
            if (best === null || Math.abs(p[2]) < best[0]) best = [Math.abs(p[2]), [kase.id, name, mount, [p[0], p[1]]]];
          }
        }
      }
    }
    return best ? best[1] : null;
  }

  // -- checks --

  /** Human-readable problems that don't stop a build but probably aren't
  what was intended. */
  warnings() {
    return this.problems().map(([message]) => message);
  }

  /** What's wrong with a picture frame: what can't go on it, and whether
  its picture still shows and its turn buttons fit. */
  _frame_problems(kase) {
    if (isTiledFrame(kase)) return this._tiled_problems(kase);
    const out = [];
    for (const spec of this.placements) {
      if (spec.case === kase.id && WALLS.includes(spec.surface)) {
        out.push([`${spec.id}: case ${kase.id} is a picture frame, whose sides are covered by its frame; put it on its ` +
          "back (bottom) or its picture (top)", [spec.id]]);
      }
    }
    for (const name of Object.keys(kase.decorations)) {
      if (WALLS.includes(name) || name === decoration.BAND) {
        out.push([`Case ${kase.id}: it's a picture frame, whose sides are covered by its frame - its ${name} decoration ` +
          "isn't made", [kase.id]]);
      }
    }
    for (const h of this.hinges) {
      if (h.cases.includes(kase.id)) out.push([`Hinge ${h.id}: case ${kase.id} is a picture frame, which can't have a hinge`, [h.id]]);
    }
    if (Math.min(kase.width, kase.depth) + 2 * (kase.wall_thickness - kase.frame_lip) <= 0) {
      out.push([`Case ${kase.id}: its frame's front (overlapping the picture by ${fmtG(kase.frame_lip)}mm) covers the whole ` +
        "picture; make the overlap smaller", [kase.id]]);
    }
    if (kase.frame_lip < 1.0 - 1e-6) {
      out.push([`Case ${kase.id}: its frame's front only overlaps the picture by ${fmtG(kase.frame_lip)}mm, which won't hold ` +
        "it in; make it at least 1mm", [kase.id]]);
    }
    if (isSimpleFrame(kase)) {
      for (const spec of this.placements) {
        if (spec.case === kase.id && spec.surface === "bottom") {
          out.push([`${spec.id}: case ${kase.id} is a simple picture frame, which has no back; put it on its picture (top)`,
            [spec.id]]);
        }
      }
      if (kase.decorations.bottom) {
        out.push([`Case ${kase.id}: it's a simple picture frame, which has no back - its bottom decoration isn't made`, [kase.id]]);
      }
      const plate = 2.0 * SNAP_RADIUS + 0.6;
      if (kase.lid_thickness < plate - 1e-6) {
        out.push([`Case ${kase.id}: its picture's plate is too thin (${fmtG(kase.lid_thickness)}mm) for the groove it snaps ` +
          `in by; make it at least ${fmtG(plate)}mm`, [kase.id]]);
      }
      if (kase.frame_hook && kase.frame_width < HOOK_WIDTH - 1e-6) {
        out.push([`Case ${kase.id}: its frame is too narrow (${fmtG(kase.frame_width)}mm) for its hook hole; make it at ` +
          `least ${fmtG(HOOK_WIDTH)}mm, or leave the hook hole out`, [kase.id]]);
      }
      if (kase.frame_hook && frameHeight(kase) < HOOK_REACH - 1e-6) {
        out.push([`Case ${kase.id}: its frame is too shallow (${fmtG(frameHeight(kase))}mm, back to front) for its hook ` +
          `hole; make it at least ${fmtG(HOOK_REACH)}mm, or leave the hook hole out`, [kase.id]]);
      }
    }
    if (kase.buttons_part && kase.frame_width < 6.0 - 1e-6) {
      out.push([`Case ${kase.id}: its frame is too narrow (${fmtG(kase.frame_width)}mm) for its turn buttons' screws; make ` +
        "it at least 6mm, or leave the buttons out", [kase.id]]);
    }
    if (kase.buttons_part && frameHeight(kase) < 6.0 - 1e-6) {
      out.push([`Case ${kase.id}: its frame is too shallow (${fmtG(frameHeight(kase))}mm, back to front) for its turn ` +
        "buttons' screws; make it at least 6mm, or leave the buttons out", [kase.id]]);
    }
    return out;
  }

  /** What's wrong with a tiled artwork: what can't go on it, and whether its
  tiles fit the printer's bed and have room for their bolts. */
  /** What a Round or Oval case can't have, its walls not being flat. */
  _curved_problems(kase) {
    const out = [];
    const what = `case ${kase.id} is ${kase.style === "Round" ? "round" : "oval"}`;
    for (const spec of this.placements) {
      if (spec.case === kase.id && WALLS.includes(spec.surface)) {
        out.push([`${spec.id}: ${what}, and nothing can go on its curved wall; put it on the floor (bottom) or the lid (top)`, [spec.id]]);
      }
    }
    for (const name of Object.keys(kase.decorations)) {
      if (WALLS.includes(name)) {
        out.push([`Case ${kase.id}: it's ${kase.style === "Round" ? "round" : "oval"}, so it's decorated on its lid (top), its ` +
          `floor (bottom) and right round its wall (the band) - its ${name} decoration isn't made`, [kase.id]]);
      }
    }
    for (const h of this.hinges) {
      if (h.cases.includes(kase.id)) out.push([`Hinge ${h.id}: ${what}, and a hinge needs a straight edge`, [h.id]]);
    }
    return out;
  }

  _tiled_problems(kase) {
    const out = [];
    for (const spec of this.placements) {
      if (spec.case === kase.id) {
        out.push([`${spec.id}: case ${kase.id} is a tiled artwork, which can't have devices or subassemblies on it`, [spec.id]]);
      }
    }
    for (const h of this.hinges) {
      if (h.cases.includes(kase.id)) out.push([`Hinge ${h.id}: case ${kase.id} is a tiled artwork, which can't have a hinge`, [h.id]]);
    }
    for (const name of Object.keys(kase.decorations)) {
      if (name !== "top") {
        out.push([`Case ${kase.id}: it's a tiled artwork, which is only decorated on its picture (top) - its ${name} ` +
          "decoration isn't made", [kase.id]]);
      }
    }
    const [, [x0, y0, x1, y1]] = tiles(kase)[0];
    const [w, d] = [x1 - x0, y1 - y0];
    const [bedX, bedY] = PRINTER_BEDS[this.printer];
    if (Math.min(Math.max(w, d) - Math.max(bedX, bedY), Math.min(w, d) - Math.min(bedX, bedY)) > 1e-6) {
      out.push([`Case ${kase.id}: its tiles are ${fmtF(w, 1)} x ${fmtF(d, 1)}mm, too big for the ${this.printer}'s ` +
        `${bedX} x ${bedY}mm bed; use more tiles`, [kase.id]]);
    }
    const shortest = 2.0 * (TILE_BLOCK_LENGTH + TILE_RIM) + 4.0;
    if (Math.min(w, d) < shortest - 1e-6 && kase.tiles_across * kase.tiles_down > 1) {
      out.push([`Case ${kase.id}: its tiles are too small (${fmtF(w, 1)} x ${fmtF(d, 1)}mm) for the blocks bolting ` +
        `them together; make them at least ${fmtG(shortest)}mm each way`, [kase.id]]);
    }
    if (kase.height < MIN_TILE_DEPTH - 1e-6) {
      out.push([`Case ${kase.id}: its tiles' rims are too shallow (${fmtG(kase.height)}mm) for the bolts and nuts ` +
        `holding them together; make the height at least ${fmtG(MIN_TILE_DEPTH)}mm`, [kase.id]]);
    }
    return out;
  }

  /** warnings() as [[message, [ids of the hinges/placements involved]]]. */
  problems() {
    const out = [];
    // A stamp's text and picture (a picture that can't be read ...).
    for (const spec of this.placements) {
      let item;
      try {
        item = spec.make();
      } catch (e) {
        continue; // (its own problem, reported elsewhere)
      }
      if (!item.STAMP) continue;
      for (const problem of item.draw()[1]) out.push([`${spec.id}: ${problem}`, [spec.id]]);
    }
    for (const kase of this.cases) {
      for (const [name, layers] of sorted(Object.entries(kase.decorations), (e) => e[0])) {
        if (name === decoration.BAND) {
          for (const problem of decoration.bandLayers(kase, layers)[1]) out.push([`Case ${kase.id} band round the walls: ${problem}`, [kase.id]]);
          // (Bent round a rounded corner deeper than it's round, it'd fold up.)
          const [corner, radius] = band.outsideCorner(kase);
          const deepest = Math.max(...Object.values(layers).map((l) => l.depth));
          if (corner === "round" && deepest >= radius - 0.2) {
            out.push([`Case ${kase.id}: its band round the walls is cut ${fmtG(deepest)}mm deep, too deep to go round its ` +
              `corners (${fmtG(radius)}mm round); make it less than ${fmtG(Math.max(0.0, radius - 0.2))}mm`, [kase.id]]);
          }
          continue;
        }
        for (const problem of decoration.faceLayers(kase, surface(kase, name, "outside"), layers)[1]) {
          out.push([`Case ${kase.id} ${name} face: ${problem}`, [kase.id]]);
        }
      }
      if (EDGE_STYLES.includes(kase.style)) {
        for (const [end, thickness] of [["floor", kase.base_thickness], ["lid", kase.lid_thickness]]) {
          const left = edgeWall(kase, thickness);
          if (left < MIN_EDGE_WALL) {
            out.push([`Case ${kase.id}: its ${fmtG(kase.edge)}mm edges leave only ${fmtF(Math.max(0.0, left), 1)}mm of wall ` +
              `where the sides meet the ${end}; make the edge smaller, or the walls and ${end} thicker`, [kase.id]]);
          }
        }
      }
      // (Hinged, a case sized by hand may not match the one it's hinged to.)
      for (const h of this.hinges) {
        if (h.cases[0] !== kase.id) continue;
        const other = this.cases.find((c) => c.id === h.cases[1]);
        if (!other || !(kase.own_size || other.own_size)) continue;
        if (Math.abs(other.width - kase.width) > 1e-6 || Math.abs(other.depth - kase.depth) > 1e-6) {
          out.push([`Hinge ${h.id}: it joins cases ${kase.id} (${fmtG(kase.width)} x ${fmtG(kase.depth)}mm inside) and ` +
            `${other.id} (${fmtG(other.width)} x ${fmtG(other.depth)}mm), which aren't the same size; size them alike`, [h.id]]);
        }
      }
      if (kase.panels) {
        // A hinge on the front or back wall has to stay on that one panel,
        // between the left and right ones.
        for (const h of this.hinges) {
          if (!h.cases.includes(kase.id) || !["front", "back"].includes(h.edge)) continue;
          const over = (this.hinge_length(h) - kase.width) / 2.0;
          if (over > 1e-6) {
            out.push([`Hinge ${h.id}: it runs across the joints between case ${kase.id}'s ${h.edge} panel and its left and ` +
              `right panels; make its margin at least ${fmtF(Math.ceil((h.margin + over) * 10 - 1e-6) / 10, 1)}`, [h.id]]);
          }
        }
      }
      if (kase.snap_fit) {
        // (The groove goes into the inner half of the wall, round its top.)
        const left = kase.wall_thickness / 2.0 - SNAP_RADIUS - SNAP_GAP / 2.0;
        if (left < SNAP_MIN_WALL - 1e-6) {
          const need = 2.0 * (SNAP_MIN_WALL + SNAP_RADIUS + SNAP_GAP / 2.0);
          out.push([`Case ${kase.id}: its walls are too thin for the snap fit's grooves; make them at least ` +
            `${fmtF(Math.ceil(need * 10 - 1e-6) / 10, 1)}mm`, [kase.id]]);
        }
        if (kase.lid_height < 4.0 * SNAP_RADIUS + 1.0 - 1e-6) {
          out.push([`Case ${kase.id}: its lid's sides are too short for the snap fit's ridges; make the lid height at least ` +
            `${fmtG(4.0 * SNAP_RADIUS + 1.0)}`, [kase.id]]);
        }
      }
      if (isFrame(kase)) {
        out.push(...this._frame_problems(kase));
        continue;
      }
      if (isCurved(kase)) out.push(...this._curved_problems(kase));
      if (joinHeight(kase) - lidFitDepth(kase) < MIN_BASE_WALL - 1e-6) {
        out.push([`Case ${kase.id}: its lid's join is ${fmtG(kase.join_drop)}mm below the top, which leaves no base walls below ` +
          `its skirt; make it at most ${fmtF(Math.max(0.0, Math.floor((kase.height - lidFitDepth(kase) - MIN_BASE_WALL) * 10 + 1e-6) / 10), 1)}`, [kase.id]]);
      }
      if (this.case_screw_frames(kase).length) {
        const lowest = screwHeight(kase) - SCREW_HOLE / 2.0;
        if (lowest < joinHeight(kase) - kase.lid_height + 0.2 - 1e-6) {
          const need = joinHeight(kase) - lowest + 0.2;
          out.push([`Case ${kase.id}: its lid's sides (lid height ${fmtG(kase.lid_height)}) are too short for the retaining ` +
            `screws, which notch their bottom edge; make it at least ${fmtF(need, 1)}`, [kase.id]]);
        }
      }
    }
    for (const h of this.hinges) {
      const a = this.case(h.cases[0]);
      const b = this.case(h.cases[1]);
      const la = edgeLength(a, h.edge);
      const lb = edgeLength(b, h.edge);
      if (Math.abs(la - lb) > 1e-6) {
        out.push([`Hinge ${h.id}: the ${h.edge} edges of ${a.id} (${fmtG(la)}) and ${b.id} (${fmtG(lb)}) differ in length`, [h.id]]);
      }
      if (this.hinge_length(h) > Math.min(outerEdgeLength(a, h.edge), outerEdgeLength(b, h.edge)) + 1e-6) {
        out.push([`Hinge ${h.id} is longer than the edge it is on`, [h.id]]);
      }
      if (this.hinge_length(h) < MIN_HINGE_LENGTH) {
        out.push([`Hinge ${h.id}: its ${fmtG(h.margin)}mm margins leave only ${fmtF(Math.max(0.0, this.hinge_length(h)), 1)}mm of hinge`, [h.id]]);
      } else if (h.cable_gap && (this.hinge_length(h) - h.cable_gap) / 2.0 < MIN_HINGE_LENGTH) {
        out.push([`Hinge ${h.id}: its ${fmtG(h.cable_gap)}mm cable gap leaves too little hinge either side of it`, [h.id]]);
      }
      if (h.open_limit && h.open_angle > h.open_limit + 1e-6) {
        out.push([`Hinge ${h.id}: its open angle (${fmtG(h.open_angle)}) is past its stop (${fmtG(h.open_limit)})`, [h.id]]);
      }
      if (h.cable_gap && h.cable_cover && h.open_angle > COVER_OPEN_LIMIT) {
        out.push([`Hinge ${h.id}: opened past ${fmtG(COVER_OPEN_LIMIT)} degrees its cable cover pinches the cable`, [h.id]]);
      }
    }

    const placed = [];
    const obstacles = {};
    for (const spec of this.placements) {
      const item = spec.make();
      const surf = this.placement_surface(spec);
      const [rw, rd] = renderedSize(spec.rotation, item.width, item.depth);
      if (spec.x < -1e-6 || spec.y < -1e-6 || spec.x + rw > surf.width + 1e-6 || spec.y + rd > surf.height + 1e-6) {
        out.push([`${spec.id} overhangs the edge of ${spec.case}'s ${spec.surface} surface`, [spec.id]]);
      }
      const toCase = this.placement_case_matrix(spec, item);
      const bodies = item.body_boxes().map((b) => b.transformedBounds(toCase));
      const kase = this.case(spec.case);
      if (item.problem) out.push([`${spec.id}: ${item.problem}`, [spec.id]]);
      if (item.OUTSIDE_ONLY && spec.mount !== "outside") out.push([`${spec.id} can only be let into the outside of a case`, [spec.id]]);
      if (item.INSIDE_ONLY && spec.mount !== "inside") out.push([`${spec.id} can only go on the inside of a case`, [spec.id]]);
      // What a device mounted outside puts inside the case has to fit in it,
      // and keep clear of the rest.
      const inside = item.inside_boxes(surf.thickness).map((b) => b.transformedBounds(toCase));
      if (spec.mount === "outside" && inside.length) {
        const interior = [0, kase.width, 0, kase.depth, 0, kase.height];
        if (inside.some((b) => [0, 1, 2].some((i) => b[2 * i] < interior[2 * i] - 0.01 || b[2 * i + 1] > interior[2 * i + 1] + 0.01))) {
          out.push([`${spec.id} doesn't fit inside ${kase.id}`, [spec.id]]);
        }
      }
      bodies.push(...inside);
      if (this.recessed(spec, item)) {
        const inRecess = geom.mul(geom.inverseRigid(this.recess_frame(spec, item)), this._recess_drop(spec, item));
        const top = Math.max(...item.body_boxes().map((b) => b.transformedBounds(inRecess)[5]));
        if (top > 1e-6) out.push([`${spec.id} stands ${fmtF(top, 1)}mm proud of its recess`, [spec.id]]);
        // The well, pillars and baseplate take room inside the case.
        const atSurface = geom.mul(toCase, geom.inverseRigid(inRecess));
        bodies.push(item.recess_box(surf.thickness).transformedBounds(atSurface));
      }
      if (spec.mount === "inside") {
        // (What goes up through the lid may reach its outside, and what lies on it.)
        const through = item.THROUGH_LID && spec.surface === "bottom";
        const interior = [0, kase.width, 0, kase.depth, 0, kase.height + (through ? kase.lid_thickness + item.above_lid() : 0.0)];
        // Body parts a connector cut makes room for are meant to leave the cavity.
        const cutBoxes = this.enabled_connector_cuts(spec, item).flatMap((cc) => cc.boxes);
        const boxes = item.body_boxes();
        for (let k = 0; k < Math.min(boxes.length, bodies.length); k++) {
          const box = boxes[k];
          const b = bodies[k];
          if (cutBoxes.some((cb) => contains(cb, box))) continue;
          if ([0, 1, 2].some((i) => b[2 * i] < interior[2 * i] - 0.01 || b[2 * i + 1] > interior[2 * i + 1] + 0.01)) {
            out.push([`${spec.id} sticks out of ${kase.id}'s cavity`, [spec.id]]);
            break;
          }
        }
      }
      // What stands in from the walls isn't kept clear of ordinary devices by
      // the layout, so say if one's in the way, and what margin would clear it.
      if (!(kase.id in obstacles)) obstacles[kase.id] = this.wall_obstacle_bounds(kase);
      const clashes = new Map(); // "side|what" -> [side, what, how far in it reaches past them]
      for (const [side, what, ob] of obstacles[kase.id]) {
        const hits = bodies.filter((b) => geom.boundsOverlap(b, ob));
        if (!hits.length) continue;
        const [axis, lowHigh] = SIDE_AXIS[side];
        const need = lowHigh === "low" ? ob[2 * axis + 1] - Math.min(...hits.map((b) => b[2 * axis]))
          : Math.max(...hits.map((b) => b[2 * axis + 1])) - ob[2 * axis];
        const key = `${side}|${what}`;
        const prev = clashes.get(key);
        clashes.set(key, [side, what, Math.max(prev ? prev[2] : 0.0, need)]);
      }
      for (const [side, what, need] of [...clashes.values()].sort((p, q) => compareValues([p[0], p[1]], [q[0], q[1]]))) {
        let advice = "";
        if (stickSides(spec.surface).includes(side)) {
          advice = ` - about ${fmtF(need + PASS_CLEARANCE, 1)}mm more on its ${side} margin would clear it`;
        }
        out.push([`${spec.id} runs into ${what}${advice}`, [spec.id]]);
      }
      for (const [otherId, otherCase, otherBodies] of placed) {
        if (otherCase === spec.case && bodies.some((a) => otherBodies.some((b) => geom.boundsOverlap(a, b)))) {
          out.push([`${spec.id} collides with ${otherId}`, [spec.id, otherId]]);
        }
      }
      placed.push([spec.id, spec.case, bodies]);
    }
    return out;
  }
}

/** Which layout group a layout item is centred with along `axis`. */
function groupKey(it, axis) {
  return axis === 2 && it.heightGroup ? it.heightGroup : it.group;
}

/** True if Box3 `inner` lies within Box3 `outer` (same frame). */
function contains(outer, inner, tolerance = 1e-6) {
  return outer.x - tolerance <= inner.x && inner.x + inner.w <= outer.x + outer.w + tolerance &&
    outer.y - tolerance <= inner.y && inner.y + inner.d <= outer.y + outer.d + tolerance &&
    outer.z - tolerance <= inner.z && inner.z + inner.h <= outer.z + outer.h + tolerance;
}

/** A design's dict (Design.to_dict()) as the design file's text, indented
by two: every number written as a float (with its ".0") except the
version, hinges' knuckles and placements' rotations. */
export function dumpDesign(d) {
  return dumps(d, (p) => (p.length === 1 && p[0] === "version") ||
    (p.length === 3 && p[0] === "hinges" && p[2] === "knuckles") ||
    (p.length === 3 && (p[0] === "devices" || p[0] === "subassemblies") && p[2] === "rotation"));
}

/** A Placement of catalogue type `typeName`, centred on `centre` ([u, v] on
the surface) or on the middle of the surface. A subassembly that can be
mounted either way gets the mounting that faces it out of the case. */
export function newPlacement(design, typeName, caseId, surfaceName, mount = "inside", centre = null, rotation = 0) {
  const surf = surface(design.case(caseId), surfaceName, mount);
  const params = {};
  const cls = catalogue.CATALOG[typeName];
  const mountings = (cls && cls.SPEC && cls.SPEC.mountings) || {};
  if (mount === "inside" && "underneath" in mountings) params.mounting = "underneath";
  else if (mount === "outside" && "top" in mountings && "underneath" in mountings) params.mounting = "top";
  const probe = catalogue.make(typeName, "probe", params);
  const [rw, rd] = renderedSize(rotation, probe.width, probe.depth);
  const [cu, cv] = centre !== null && centre !== undefined ? centre : [surf.width / 2.0, surf.height / 2.0];
  const prefix = typeName.toLowerCase();
  const spec = new Placement(design.unique_id(prefix), typeName, caseId, {
    surface: surfaceName, mount, x: roundHalfEven(cu - rw / 2.0, 1), y: roundHalfEven(cv - rd / 2.0, 1), rotation,
  });
  // Only when it differs from the default, so the file stays tidy.
  const dflt = (cls.all_params().mounting || [null])[0];
  for (const [k, v] of Object.entries(params)) if (v !== dflt) spec.params[k] = v;
  return spec;
}
