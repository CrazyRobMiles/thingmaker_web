/* Devices described as data: a board on pillars, what it cuts through the
surface it's mounted on, and the openings its connectors need in the case.
One generic class (defineDevice()) makes a catalogue device of each, so a
new device is a definition in lib/library/ and nothing more. They're ported
from boxmaker.py (a FreeCAD macro) with tools/boxmaker/ - see the README's
"Devices from boxmaker" - and can be written by hand just as well.

A definition, everything in mm, measured in the BOARD's frame (x 0..width,
y 0..depth across the board as seen from above, the board's corner at its
footprint's corner and the mounting surface at z = 0):

  type, displayName, description - its name in designs, and in the editor
  source - where it came from (for people, not used)
  board: {width, depth, thickness, boxed} - thickness 0 for a device with no
    board of its own to show (a holder, say: what it holds is one of its
    parts); boxed: false for one whose parts are all there is of it, its
    board only setting where its top (its face) is
  pillars: {radius, height, holeRadius, countersinkRadius, countersinkHeight,
    holeBelow, through, byHand, at: [[x, y], ...]} - what it stands on, screwed into
    (pillarType says how: through, from underneath, or into the pillar only;
    through: true for screws in from outside the surface, through it and the
    pillars, into the device - holes right through, recessed countersinkRadius
    and countersinkHeight for their heads - rather than into the pillars;
    holeBelow: how far a screw hole into the pillar goes on into the surface;
    byHand: why, where they aren't boxmaker's)
  openings: [{description, circle: [x, y, r]}, {description, box: [x, y, w,
    d]}, {description, ring: [cx, cy, radius, count, r], angle} (count
    holes of radius r round a circle, the first at angle degrees) or
    {description, grid: [x0, y0, dx, dy, nx, ny, r]} (nx by ny holes of
    radius r, the first at x0, y0), with skin: mm left at the outside face
    (0 = right through) or depth: how far it goes into the inside face (a
    pocket, not a hole), throughPillars: true for one that goes on up to
    the pillars' tops, cutting away any part of them over it, and pipe: {height, wall} for a tube that stands
    round a round one to height above the surface (a light pipe)] - holes
    through the surface it's mounted on. byHand: why, on one that isn't
    boxmaker's (the tests leave it out when they compare). when: {param:
    value} for one that's only there with that setting (see params)
  blocks: [{x, y, w, d, h}] - plain supports standing on the surface, with
    no screw
  keepClear: [{description, box: [x, y, w, d]}] - space kept clear of the
    pillars, cut out of them from the surface up to their tops (room for a
    connector between them, say)
  rims: [{description, x, y, r, wall, h}] - a tube standing on the surface,
    centred at x, y, r inside and wall thick, h high - or, without h, up to
    the pillars' tops, to meet what stands on them (a seal round a speaker)
  parts: [{label, x, y, z, w, d, h}] - what stands on the board, z from its
    top, for the editor's preview and the collision checks (z and h may be
    functions of the device, for sizes that are its settings)
  connectors: {name: {description, edge: "bottom" | "top" | "left" | "right",
    width, centre, height, depth, overhang, z}, or {description, up: [x, y,
    w, d], z, height}} - openings it needs in the case (Connector.onEdge(),
    or a "up" opening above it, through whatever's there); off: true for
    one that starts switched off (an opening only some cases want - it's
    switched on in the editor, as any connector cut is)
  settings: {connectorClearance, connectorReach, ...} - its own values for
    the devices' settings
  params: {name: [default, description, [choices...]]} - settings of its
    own, shown in the editor and kept in designs (openings' when picks
    between them)
  throughLid: {onLid} for one on the floor that goes up through a hole in
    the lid (its "up" opening), the top of its board (its face - a screen's
    glass, say) onLid above the lid's outside: 0 for one level with it, or a
    screen's glass's thickness for glass that lies on the lid, round the
    hole (a number, or the name of one of its params): the case is made
    exactly the height for that
  margins: {left, right, front, back, bottom, top} - its own defaults for
    the space round it (mm), where 0.5 is too little (room for the
    retaining screws' nut blocks, say)
  category: what sort of thing it is, for grouping the editor's lists - one
    of catalogue.CATEGORIES ("cpu", "sound", "light", "button" ...)
  mount: "inside" (the default), "outside", or null - which side of a
    surface a new one goes on, whichever side was clicked (null: that one)
  buttonCaps: {name, height, clearance, proud, flange, play, at:
    [{description, circle: [x, y, r], flange: [x0, y0, x1, y1]}]} - for a
    board face down on its pillars with push buttons on its face: a hole of
    radius r through the surface over each button, and a printed cap in it
    (one part, `name`, all the caps), clearance smaller all round, standing
    proud out past the outside face, with a flange (x0..x1, y0..y1, flange
    thick) to keep it in. The flange sits in a pocket in the surface's
    inside face (clearance bigger all round, flange + play deep), its back
    flush with that face, so the board screws down on to the pillars without
    pressing the buttons; where a button's top is further in than that - it
    is height (the button_height setting, if it has one) off the board's
    face, the board's face being the pillars' tops - the cap has a nub
    reaching down to it. With a button_caps setting, "no" leaves the caps
    (and their pockets) out and keeps the holes. */
import { BUILT_IN, classAttrs, Connector, HorizontalAlignment, PILLAR_HOLE_OVERRUN, PillarSupportedDevice, PillarType, union,
  VerticalAlignment } from "./devices.js";
import { Box3 } from "./geom.js";
import { fmtG } from "./numbers.js";
import * as Part from "./kernel.js";
import alpha14Seg from "./library/alpha14seg.js";
import audioAmplifier from "./library/audioamplifier.js";
import bigButton from "./library/bigbutton.js";
import bme280 from "./library/bme280.js";
import ccs811 from "./library/ccs811.js";
import dcToDc from "./library/dctodc.js";
import dfPlayer from "./library/dfplayer.js";
import displayHatMini from "./library/displayhatmini.js";
import doitEsp32 from "./library/doitesp32.js";
import esp32Display28 from "./library/esp32display28.js";
import esp32S3TouchLcd7 from "./library/esp32s3touchlcd7.js";
import hugeButton from "./library/hugebutton.js";
import joystick from "./library/joystick.js";
import leonardo from "./library/leonardo.js";
import mediumButton from "./library/mediumbutton.js";
import neoPixel8x8LightPipes from "./library/neopixel8x8lightpipes.js";
import pico from "./library/pico.js";
import pirSensor from "./library/pirsensor.js";
import pixelRingLightPipes from "./library/pixelringlightpipes.js";
import rfidSensor from "./library/rfidsensor.js";
import rotaryPot from "./library/rotarypot.js";
import smallNeoPixel8x8LightPipes from "./library/smallneopixel8x8lightpipes.js";
import smallOled from "./library/smalloled.js";
import smallOledWindow from "./library/smalloledwindow.js";
import smallPirSensor from "./library/smallpirsensor.js";
import smallSpeaker from "./library/smallspeaker.js";
import wemos from "./library/wemos.js";

/** The definitions (the editor sorts them). */
export const DEFINITIONS = [
  alpha14Seg, audioAmplifier, bigButton, bme280, ccs811, dcToDc, dfPlayer, displayHatMini, doitEsp32, esp32Display28, esp32S3TouchLcd7, hugeButton, joystick, leonardo, mediumButton, neoPixel8x8LightPipes, pico, pirSensor, pixelRingLightPipes, rfidSensor, rotaryPot, smallNeoPixel8x8LightPipes, smallOled, smallOledWindow, smallPirSensor, smallSpeaker, wemos,
];

function connectorsOf(def) {
  const table = {};
  for (const [name, c] of Object.entries(def.connectors || {})) {
    if (c.edge) {
      table[name] = Connector.onEdge(c.description || name, c.edge, def.board.width, def.board.depth,
        { width: c.width, centre: c.centre, height: c.height, depth: c.depth, overhang: c.overhang ?? 0.0, z: c.z ?? 0.0 });
    } else if (c.up) {
      const [x, y, w, d] = c.up;
      table[name] = new Connector(c.description || name, x, y, c.z ?? 0.0, w, d, c.height ?? 1.0, "up");
    } else throw new Error(`${def.type}'s connector ${name} has neither an edge nor "up"`);
    table[name].off = Boolean(c.off);
  }
  return table;
}

/** A definition's openings with its rings made into their holes. */
export function expandOpenings(openings = []) {
  return openings.flatMap((o) => {
    if (o.grid) {
      const { grid: [x0, y0, dx, dy, nx, ny, r], ...rest } = o;
      return Array.from({ length: nx * ny }, (_, k) => ({ ...rest, circle: [x0 + (k % nx) * dx, y0 + Math.floor(k / nx) * dy, r] }));
    }
    if (!o.ring) return [o];
    const [cx, cy, radius, count, r] = o.ring;
    const { ring, angle = 0.0, ...rest } = o;
    return Array.from({ length: count }, (_, i) => {
      const a = ((angle + (i * 360) / count) * Math.PI) / 180;
      return { ...rest, circle: [cx + radius * Math.cos(a), cy + radius * Math.sin(a), r] };
    });
  });
}

// The least a surface is left under a button cap's pocket (mm).
const MIN_POCKET_SKIN = 0.6;

/** The catalogue device class a definition describes. */
export function defineDevice(def) {
  const pillars = def.pillars || { at: [] };
  const openings = expandOpenings(def.openings);
  const blocks = def.blocks || [];
  const rims = def.rims || [];
  const keepClear = def.keepClear || [];
  const caps = def.buttonCaps || null;
  // (A cap's button's hole is an opening like any other.)
  // (A cap's button's hole is an opening like any other; its flange's pocket is one there only with the caps.)
  const capPlay = caps ? caps.play ?? 0.3 : 0.0;
  const capFlange = caps ? caps.flange ?? 0.8 : 0.0;
  const capGap = caps ? caps.clearance ?? 0.25 : 0.0;
  if (caps) {
    openings.push(...caps.at.map((c) => ({ description: c.description, circle: c.circle, skin: 0 })));
    openings.push(...caps.at.map((c) => {
      const [x0, y0, x1, y1] = c.flange;
      return { description: `${c.description}'s cap's flange`, box: [x0 - capGap, y0 - capGap, x1 - x0 + 2 * capGap, y1 - y0 + 2 * capGap],
        depth: capFlange + capPlay, capPocket: true };
    }));
  }
  const own = def.params || {};
  const cls = class extends PillarSupportedDevice {
    constructor(partName, { xMargin = 0.5, yMargin = 0.5, pillarType = pillars.through ? PillarType.NUT_AND_BOLT : PillarType.DEFAULT,
      pillarHeight = pillars.height ?? 0.0,
      scrunchX = 0, scrunchY = 0, verticalAlignment = VerticalAlignment.CENTRE,
      horizontalAlignment = HorizontalAlignment.CENTRE, ...settings } = {}) {
      super(def.type, partName, def.board.width, def.board.depth, {
        verticalAlignment, horizontalAlignment, xMargin, yMargin, pillarType, scrunchX, scrunchY,
        pillarRadius: pillars.radius ?? 2.5, pillarHeight, holeRadius: pillars.holeRadius ?? 1.0,
        holeCounterSinkHeight: pillars.countersinkHeight ?? 1.0, holeCounterSinkRadius: pillars.countersinkRadius ?? 3.0,
      });
      for (const [name, [dflt, , choices]] of Object.entries(own)) {
        const value = settings[name] ?? dflt;
        if (choices && !choices.includes(value)) {
          throw new Error(`${def.displayName || def.type}'s ${name} must be one of ${choices.join(", ")} (got '${value}')`);
        }
        this[name] = value;
      }
      if (this._capsMade() && this._capsTop() < -capPlay) {
        throw new Error(`${def.displayName || def.type}: its buttons (${fmtG(this.pillarHeight - this._capsTop())}mm) stand ` +
          `more than ${fmtG(capPlay)}mm taller than its pillars (${fmtG(this.pillarHeight)}mm): there's no room for its button caps`);
      }
    }

    _capsMade() {
      return caps !== null && this.button_caps !== "no";
    }

    /** How far the buttons' tops are from the surface (its inside face, z 0). */
    _capsTop() {
      return this.pillarHeight - (this.button_height ?? caps.height ?? 1.5);
    }

    /** The button caps, as one part: each a shaft through its hole, standing
    proud of the outside face (z -baseHeight), a flange in its pocket, its
    back flush with the inside face (z 0) - or as far in as the button, if
    that's in the pocket - and a nub on to the button, if it's further in. */
    extra_parts(baseHeight) {
      if (!this._capsMade()) return {};
      this._checkPockets(baseHeight);
      const top = this._capsTop();
      const back = Math.min(top, 0.0);
      const proud = caps.proud ?? 1.0;
      const shapes = caps.at.map((c) => {
        const [x, y, r] = c.circle;
        const [x0, y0, x1, y1] = c.flange;
        const z0 = -baseHeight - proud;
        const at = [this.xMargin + x, this.yMargin + y];
        const shaft = Part.makeCylinder(r - capGap, top - z0, [...at, z0]);
        return shaft.fuse(Part.makeBox(x1 - x0, y1 - y0, capFlange, [this.xMargin + x0, this.yMargin + y0, back - capFlange]));
      });
      return { [caps.name || "button_caps"]: union(shapes) };
    }

    /** Whether the surface is thick enough for the caps' pockets. */
    _checkPockets(baseHeight) {
      if (this._capsMade() && baseHeight - capFlange - capPlay < MIN_POCKET_SKIN - 1e-9) {
        throw new Error(`${def.displayName || def.type}: the surface it's on (${fmtG(baseHeight)}mm) is too thin for its button ` +
          `caps' pockets (${fmtG(capFlange + capPlay)}mm deep, and ${fmtG(MIN_POCKET_SKIN)}mm left under them)`);
      }
    }

    /** The openings, for its settings. */
    _openings() {
      return openings.filter((o) => (o.capPocket ? this._capsMade() : true) &&
        (!o.when || Object.entries(o.when).every(([k, v]) => this[k] === v)));
    }

    _pillarPositions(x, y) {
      return pillars.at.map(([px, py]) => [x + this.xMargin + px, y + this.yMargin + py]);
    }

    /** A screw hole into the pillar, going on holeBelow into the surface. */
    pillarCutter(x, y, baseHeight) {
      const below = pillars.holeBelow ?? 0.0;
      if (below > 0 && this.pillarType === PillarType.BOLT_ONLY) {
        return Part.makeCylinder(this.holeRadius, this.pillarHeight + below + PILLAR_HOLE_OVERRUN, [x, y, -below]);
      }
      return super.pillarCutter(x, y, baseHeight);
    }

    /** The pillars, the light pipes, the supports and the rims. */
    get_fuser(x, y, baseHeight) {
      const bx = x + this.xMargin;
      const by = y + this.yMargin;
      const pipes = this._openings().filter((o) => o.pipe).map((o) => {
        const z0 = -baseHeight + (o.skin ?? 0.0);
        return Part.makeCylinder(o.circle[2], o.pipe.height - z0, [bx + o.circle[0], by + o.circle[1], z0]);
      });
      // (from the outside face up, as pillars are, so they're one with the surface)
      const supports = blocks.map((b) => Part.makeBox(b.w, b.d, b.h + baseHeight, [bx + b.x, by + b.y, -baseHeight]));
      const rimTubes = rims.map((r) => {
        const h = (r.h ?? this.pillarHeight) + baseHeight;
        const at = [bx + r.x, by + r.y, -baseHeight];
        return Part.makeCylinder(r.r + r.wall, h, at).cut(Part.makeCylinder(r.r, h, at));
      });
      const fuser = union([pillars.at.length ? super.get_fuser(x, y, baseHeight) : null, ...pipes, ...supports, ...rimTubes]);
      if (!fuser || !keepClear.length) return fuser;
      const clear = keepClear.map((k) => Part.makeBox(k.box[2], k.box[3], this.pillarHeight + 1.0, [bx + k.box[0], by + k.box[1], 0.0]));
      return fuser.cut(union(clear));
    }

    /** The pillars' holes, and the openings through the surface it's on
    (inside any pipe round them: cut after the pipe's added, a pipe's
    opening is its inside). */
    get_cutter(x, y, baseHeight) {
      this._checkPockets(baseHeight);
      const bx = x + this.xMargin;
      const by = y + this.yMargin;
      const holes = this._openings().map((o) => {
        const z0 = o.depth ? -o.depth : o.skin ? -baseHeight + o.skin : -baseHeight - 1.0;
        const h = (o.pipe ? o.pipe.height + 0.5 : o.throughPillars ? this.pillarHeight + 0.5 : 1.0) - z0;
        if (o.circle) return Part.makeCylinder(o.circle[2] - (o.pipe ? o.pipe.wall : 0.0), h, [bx + o.circle[0], by + o.circle[1], z0]);
        return Part.makeBox(o.box[2], o.box[3], h, [bx + o.box[0], by + o.box[1], z0]);
      });
      return union([pillars.at.length ? super.get_cutter(x, y, baseHeight) : null, ...holes]);
    }

    /** A part's size: a number, or a function of its settings. */
    _size(v) {
      return typeof v === "function" ? v(this) : v;
    }

    /** How far its face stands above the lid's outside, going through it. */
    above_lid() {
      const on = def.throughLid?.onLid ?? 0.0;
      return typeof on === "string" ? this[on] : on;
    }

    /** Where the lid's outside goes, above the surface, for one going
    through it: its face (the top of its board), less what lies on the lid. */
    lid_top() {
      return this.board_frame()[2] - this.above_lid();
    }

    body_boxes() {
      const [bx, by, top] = this.board_frame();
      return [...this.pillar_boxes(),
        ...(this.boardThickness > 0 && def.board.boxed !== false ? [new Box3(bx, by, this.pillarHeight, this.boardWidth, this.boardDepth, this.boardThickness, "board")] : []),
        ...(def.parts || []).map((p) => new Box3(bx + p.x, by + p.y, top + this._size(p.z ?? 0.0), p.w, p.d, this._size(p.h), p.label)),
        ...this._openings().filter((o) => o.pipe).map((o) => new Box3(bx + o.circle[0] - o.circle[2], by + o.circle[1] - o.circle[2], 0.0,
          2 * o.circle[2], 2 * o.circle[2], o.pipe.height, "light pipe")),
        ...blocks.map((b) => new Box3(bx + b.x, by + b.y, 0.0, b.w, b.d, b.h, "support")),
        ...rims.map((r) => new Box3(bx + r.x - r.r - r.wall, by + r.y - r.r - r.wall, 0.0, 2 * (r.r + r.wall), 2 * (r.r + r.wall),
          r.h ?? this.pillarHeight, r.description || "rim")),
        ...this.connector_body_boxes()];
    }
  };
  Object.defineProperty(cls, "name", { value: def.type });
  classAttrs(cls, {
    DISPLAY_NAME: def.displayName || def.type,
    DESCRIPTION: def.description || "",
    DEFINITION: def,
    PARAMS: { ...(pillars.at.length ? { pillarHeight: [pillars.height, "Pillar height (mm)"] } : {}), ...own },
    boardWidth: def.board.width,
    boardDepth: def.board.depth,
    boardThickness: def.board.thickness ?? 1.6,
    CONNECTORS_TABLE: connectorsOf(def),
    DEFAULT_MOUNT: def.mount === undefined ? "inside" : def.mount,
    // (Holes through the surface, or not far off: not a pocket in its inside face.)
    CUTS_THROUGH: expandOpenings(def.openings).some((o) => !o.depth),
    CATEGORY: def.category || "other",
    THROUGH_LID: Boolean(def.throughLid),
    ...(def.margins ? { COMMON_PARAMS: marginDefaults(def.margins) } : {}),
    // (Its button caps are one part of several pieces.)
    ...(caps ? { LOOSE_PARTS: [caps.name || "button_caps"] } : {}),
    ...(def.settings || {}),
  });
  return cls;
}

/** The devices' COMMON_PARAMS with a definition's own margins (`margins`:
{side: mm}) as the defaults. */
function marginDefaults(margins) {
  const params = { ...PillarSupportedDevice.COMMON_PARAMS };
  for (const [side, mm] of Object.entries(margins)) {
    const name = `margin_${side}`;
    if (!(name in params)) throw new Error(`no margin ${side} (known: left, right, front, back, bottom, top)`);
    params[name] = [mm, params[name][1]];
  }
  return params;
}

/** {type: class} for every definition - added to the built-in devices. */
export const LIBRARY = {};
for (const def of DEFINITIONS) {
  if (def.type in BUILT_IN) throw new Error(`there are two devices called ${def.type}`);
  LIBRARY[def.type] = defineDevice(def);
}
Object.assign(BUILT_IN, LIBRARY);
