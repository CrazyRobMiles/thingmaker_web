// The properties panel: the settings of whatever is selected, each change
// sent to the server as an edit (ctx.change).
import { typeSelect } from "./groups.js";
import { fmtG, roundHalfEven } from "/lib/numbers.js";
// (A size worked out from others, rounded to the micrometre.)
const roundTo = (v) => roundHalfEven(v, 6);

export const SNAP = 0.5; // mm - drag positions snap to this, and X/Y step by it

/** A setting's name as the editor shows it: "connectorClearance" ->
"Connector clearance". */
export function paramLabel(name) {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").split(/\s+/).filter(Boolean);
  return [words[0][0].toUpperCase() + words[0].slice(1).toLowerCase(), ...words.slice(1).map((w) => w.toLowerCase())].join(" ");
}

const DECORATION_SPINS = {
  angle: [-360, 360, 5, 1], across: [-1000, 1000, 1, 1], up: [-1000, 1000, 1, 1], size: [0.5, 500, 1, 1], zoom: [0.01, 100, 0.1, 2],
  depth: [0.1, 50, 0.1, 2], gap: [0, 20, 0.1, 1], threshold: [0, 255, 5, 0], columns: [1, 512, 1, 0], colours: [1, 16, 1, 0],
  spacing: [0, 0.45, 0.05, 2], line_width: [0.1, 20, 0.1, 2], detail: [0.05, 5, 0.05, 2], clearance: [0, 2, 0.05, 2],
  tile_size: [1, 200, 0.5, 1], tile_gap: [-50, 200, 0.5, 1], tile_angle: [0, 360, 5, 1], seed: [0, 99999, 1, 0],
};

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, "");
    else e.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

class Form {
  constructor(container) {
    this.root = container;
    this.widgets = {};
  }

  heading(text) {
    this.root.append(el("h3", {}, text));
  }

  note(text) {
    this.root.append(el("div", { class: "note" }, text));
  }

  row(label, widget, tip = "") {
    this.root.append(el("div", { class: "row", title: tip || null }, el("label", {}, label), el("div", { class: "field" }, widget)));
  }

  add(widget) {
    this.root.append(widget);
  }

  /** A number field that applies its value on Enter or when it loses focus,
  rounded to `decimals` places as a spin box would. */
  spin(value, onChange, { lo = -5000, hi = 5000, step = 1, decimals = 1, unit = "mm", zero = null, key = null } = {}) {
    const input = el("input", { type: "number", min: lo, max: hi, step });
    input.value = String(roundHalfEven(value, decimals));
    input.addEventListener("change", () => {
      let v = Number(input.value);
      if (input.value === "" || Number.isNaN(v)) {
        input.value = String(roundHalfEven(value, decimals));
        return;
      }
      v = Math.min(hi, Math.max(lo, roundHalfEven(v, decimals)));
      input.value = String(v);
      if (v !== roundHalfEven(value, decimals)) onChange(v);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") input.blur();
    });
    if (key) this.widgets[key] = input;
    const parts = [input];
    if (unit) parts.push(el("span", { class: "unit" }, unit));
    if (zero) parts.push(el("span", { class: "unit", title: `0 = ${zero}` }, `(0 = ${zero})`));
    return parts;
  }

  combo(options, current, onChange) {
    const select = el("select");
    for (const o of options) {
      const [value, text] = Array.isArray(o) ? o : [o, o];
      const option = el("option", { value: String(value) }, String(text));
      if (String(value) === String(current)) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => onChange(select.value));
    return select;
  }

  line(text, onChange) {
    const input = el("input", { type: "text" });
    input.value = text;
    const commit = () => {
      if (input.value !== text) onChange(input.value);
    };
    input.addEventListener("change", commit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") input.blur();
    });
    return input;
  }

  check(label, checked, onChange, { disabled = false, tip = "" } = {}) {
    const box = el("input", { type: "checkbox", disabled });
    box.checked = checked;
    box.addEventListener("change", () => onChange(box.checked));
    return el("label", { class: "checkrow", title: tip || null }, box, label);
  }

  buttons(...buttons) {
    this.root.append(el("div", { class: "buttons" }, ...buttons));
  }
}

function button(text, onClick, { disabled = false, cls = "" } = {}) {
  return el("button", { type: "button", onclick: onClick, disabled, class: cls || null }, text);
}

/** Fill `container` with the properties of `ctx.selection`. ctx: {design,
view, meta, selection, change(edit, rebuild), select(selection),
addPlacementDialog(kind), addPlacement(type, case, surface, mount),
rotate(id), deleteSelected(), browsePicture(current) -> path, rename(old,
new)}. Returns {x, y} inputs for the selected placement, to update while
it's dragged. */
export function renderProps(container, ctx) {
  const scroll = container.parentElement.scrollTop;
  const same = container.dataset.shown === JSON.stringify(ctx.selection);
  const focusIndex = same ? [...container.querySelectorAll("input, select, button")].indexOf(document.activeElement) : -1;
  container.replaceChildren();
  container.dataset.shown = JSON.stringify(ctx.selection);
  const form = new Form(container);
  const sel = ctx.selection;
  try {
    if (!sel) designProps(form, ctx);
    else if (sel[0] === "case") caseProps(form, ctx, ctx.design.cases.find((c) => c.id === sel[1]));
    else if (sel[0] === "hinge") hingeProps(form, ctx, ctx.design.hinges.find((h) => h.id === sel[1]));
    else if (sel[0] === "placement") placementProps(form, ctx, sel[1]);
    else if (sel[0] === "surface") surfaceProps(form, ctx, sel[1], sel[2], sel[3]);
  } catch (e) {
    console.error(e);
    container.replaceChildren();
    designProps(new Form(container), ctx);
  }
  if (same) {
    container.parentElement.scrollTop = scroll;
    const fields = [...container.querySelectorAll("input, select, button")];
    if (focusIndex >= 0 && fields[focusIndex]) fields[focusIndex].focus();
  }
  return form.widgets;
}

function designProps(form, ctx) {
  form.heading("Design");
  form.row("Name", form.line(ctx.design.name, (t) => ctx.change({ op: "rename_design", name: t })));
  const printers = ctx.meta.printers || ["P1S"];
  form.row("Printer", form.combo(printers, ctx.design.printer || printers[0], (v) => ctx.change({ op: "set_printer", printer: v }, false)),
    "The Bambu Lab printer Build's Bambu Studio project (print/<design file name>.3mf) is set up for: its bed, filaments and settings");
  const colourings = ctx.meta.colourings || ["inlays"];
  const colouringNames = { inlays: "Inlays", painted: "Painted" };
  form.row("Colour rendering", form.combo(colourings.map((c) => [c, colouringNames[c] || c]), ctx.design.colouring || colourings[0],
    (v) => ctx.change({ op: "set_colouring", colouring: v })),
    "How the Bambu Studio project colours text and pictures. Inlays: each colour a part of its own, set in a pocket " +
    "(Clearance and Depth apply). Painted: each part one piece with the colours painted on its surface, as Bambu Studio's " +
    "colour painting does - the colours meet with no gap, and the slicer decides how deep they go");
  paletteProps(form, ctx);
  form.note("Start with Add thing. Click a case surface to select it (hide Lids to reach the inside), then right-click it to " +
    "add a device or a subassembly. Drag them to move them; arrow keys nudge, R rotates. Join cases with Add hinge. Build " +
    "(F5) makes the STL files. Devices are built into thingmaker; subassemblies are made from STL files with File > New " +
    "subassembly.");
}

/** The design's palette's colours its printer can print (the first as many as it has filaments). */
function paletteColours(ctx) {
  const palette = ctx.design.palette;
  if (!palette) return [];
  return palette.colours.slice(0, printerSlots(ctx));
}

function printerSlots(ctx) {
  return (ctx.meta.printerSlots || {})[ctx.design.printer || "P1S"] || 4;
}

const NO_PALETTE = "(none)";

/** The design's palette: chosen from those in the palettes folder, made
from a Bambu Studio project, or made the default. */
function paletteProps(form, ctx) {
  const palettes = ctx.palettes || [];
  const current = ctx.design.palette || null;
  const names = [NO_PALETTE, ...palettes.map((p) => p.name)];
  // (A design keeps its own copy: one from elsewhere, or whose file has gone, is still shown.)
  if (current && !names.includes(current.name)) names.push(current.name);
  const choose = (name) => {
    const chosen = palettes.find((p) => p.name === name);
    return ctx.change({ op: "set_palette", palette: chosen ? { name: chosen.name, colours: chosen.colours.map((c) => c.colour) } : null });
  };
  form.row("Filament palette", form.combo(names, current ? current.name : NO_PALETTE, (v) => (v === NO_PALETTE || palettes.some((p) => p.name === v)) && choose(v)),
    "The filaments' colours the design is printed in (in the palettes folder). A case is printed in filament 1 unless its " +
    "Filament setting picks another; text and pictures go to the filament nearest each of their colours. A printer with " +
    "fewer filaments uses only the first of them.");
  const slots = printerSlots(ctx);
  const filaments = el("div", { class: "filaments" });
  if (current) {
    const named = (palettes.find((p) => p.name === current.name) || { colours: [] }).colours;
    current.colours.forEach((c, i) => {
      const info = named[i] && named[i].colour === c ? [named[i].type, named[i].name].filter(Boolean).join(" ") : "";
      const used = i < slots;
      const title = `Filament ${i + 1}: ${c}${info ? ` (${info})` : ""}${used ? "" : ` - not used: the ${ctx.design.printer || "P1S"} has ${slots} filaments`}`;
      filaments.append(el("span", { class: used ? "filament" : "filament unused", title }, el("b", {}, String(i + 1)), swatch(c, title)));
    });
  }
  const from3mf = button("From a 3MF...", async () => {
    const name = await ctx.paletteFrom3mf();
    if (name) await choose(name);
  }, { cls: "small" });
  from3mf.title = "Make a palette of the filaments a Bambu Studio project (.3mf) is set up with, keep it in the palettes folder, and use it";
  const file = current ? palettes.find((p) => p.name === current.name) : null;
  const makeDefault = button("Make default", () => ctx.makeDefaultPalette(current.name), { cls: "small", disabled: !file || file.isDefault });
  makeDefault.title = "Make this the default palette, which new designs start with";
  const remove = button("Delete", () => ctx.deletePalette(current.name), { cls: "small", disabled: !file || file.isDefault });
  remove.title = "Delete this palette from the palettes folder (the design keeps its colours)";
  filaments.append(from3mf, makeDefault, remove);
  form.add(filaments);
}

function caseProps(form, ctx, c) {
  const { meta } = ctx;
  const id = c.id;
  const set = (field, value, rebuild = true) => ctx.change({ op: "set", kind: "case", id, field, value }, rebuild);
  form.heading(`Case ${id}`);
  form.row("Id", form.line(id, (t) => ctx.rename(id, t)));
  form.row("Style", form.combo(meta.caseStyles, c.style, (v) => set("style", v)));
  {
    // The filament its own parts are printed in: its colour, from the design's palette.
    const colours = paletteColours(ctx);
    const slots = Math.max(printerSlots(ctx), c.filament || 1);
    const choices = Array.from({ length: slots }, (_, i) => [String(i + 1), colours[i] ? `${i + 1}: ${colours[i]}` : String(i + 1)]);
    const pick = colours.map((colour, i) => {
      const b = el("button", { type: "button", class: `swatch pick${i + 1 === (c.filament || 1) ? " chosen" : ""}`,
        style: `background:${colour}`, title: `Filament ${i + 1}: ${colour}` });
      b.addEventListener("click", () => set("filament", i + 1));
      return b;
    });
    form.row("Filament", [form.combo(choices, String(c.filament || 1), (v) => set("filament", Number(v))),
      ...(pick.length ? [el("span", { class: "picks" }, ...pick)] : [])],
      "The filament (AMS slot) the case itself is printed in, so its colour: one of the design's palette. Its text and " +
      "pictures are in their own filaments; a colour of theirs printed in this one matches the case.");
  }
  if ((meta.screwStyles || []).includes(c.style) || (meta.curvedStyles || []).includes(c.style)) {
    form.add(form.check("Snap fit", !!c.snap_fit, (v) => set("snap_fit", v), {
      tip: "Hold the lid on with ridges round the inside of its sides that snap into grooves round the base's walls, " +
        "instead of retaining screws (as the wordsearch clock's case does). The walls need to be at least 2.7mm thick.",
    }));
  }
  if ((meta.screwStyles || []).includes(c.style) && !c.snap_fit) {
    form.add(form.check("Nuts on the lid's screws", c.screw_nuts !== false, (v) => set("screw_nuts", v), {
      tip: "The lid's M3 retaining screws go into nuts held in blocks inside the base's walls. Untick it to leave the " +
        "nuts and their blocks out (they take up room inside the case): the screws go straight into the walls.",
    }));
  }
  const frame = c.style === meta.frameStyle;
  const tiled = frame && c.frame_type === "tiled";
  // A Round or Oval case (lib/curved.js): its inside size across the curve, through the corners of the rectangle
  // what's in it is laid out in.
  const curved = (meta.curvedStyles || []).includes(c.style);
  const round = c.style === "Round";
  const tenth = (v) => Math.round(v * 10) / 10;
  const across = !curved ? null : round ? Array(2).fill(Math.hypot(c.width, c.depth)) : [c.width * Math.SQRT2, c.depth * Math.SQRT2];
  if (curved) {
    form.note(`${round ? "A round" : "An oval"} box. What's in it is laid out in a rectangle on its floor and lid, and its ` +
      `wall goes round that, through the rectangle's corners. Nothing goes on its curved wall, but a device's ` +
      "openings still cut out through it, and text and pictures can go right round it (Band round the wall). The lid " +
      "is a push fit, with no screws, or snaps on with Snap fit.");
  }
  if (frame) {
    if (tiled) {
      form.note("A tiled artwork, lying on its back: its picture is on a plate (the top) printed in tiles, face down, " +
        "for a picture bigger than the printer's bed. Each tile has a rim round its back, the height deep; the tiles " +
        "bolt together through blocks across the seams behind the picture (M3 x 20 bolts and M3 nuts), so nothing " +
        "shows on the front. Make a small one first to try the fit.");
    } else if (c.frame_type === "simple") {
      form.note("A simple picture frame, lying on its back: its picture is on a plate (the top) that snaps into the " +
        "frame from behind, its front over the plate's edges, with a hook hole in the back of the frame's top rail. " +
        "The height is how far the frame stands out behind the picture. Both print face down.");
    } else {
      form.note("A picture frame, lying on its back: its picture is on a plate (the top) in front of a tray (its back, the " +
        "bottom, with room behind the picture for anything in it); the frame goes round them, its front over the plate's " +
        "edges, and turn buttons screwed to it hold the back in. They print face down.");
    }
    const titles = { frame_type: "Type", frame_width: "Frame width", frame_lip: "Over the picture", frame_front: "Front thickness", frame_profile: "Profile" };
    for (const [name, , label, choices] of meta.frameFields) {
      // (A tiled artwork has no frame.)
      if (tiled && name !== "frame_type") continue;
      const title = titles[name] || paramLabel(name);
      if (choices) form.row(title, form.combo(choices, c[name], (v) => set(name, v)), label);
      else form.row(title, form.spin(c[name], (v) => set(name, v), { lo: 0.5, hi: 500 }), label);
    }
    if (tiled) {
      const tip = "How many tiles the picture is printed in, across and down.";
      form.row("Tiles across", form.spin(c.tiles_across ?? 2, (v) => set("tiles_across", Math.round(v)), { lo: 1, hi: meta.maxTiles, step: 1, decimals: 0, unit: "" }), tip);
      form.row("Tiles down", form.spin(c.tiles_down ?? 2, (v) => set("tiles_down", Math.round(v)), { lo: 1, hi: meta.maxTiles, step: 1, decimals: 0, unit: "" }), tip);
      const [w, d] = [(c.width + 2 * c.wall_thickness) / (c.tiles_across ?? 2), (c.depth + 2 * c.wall_thickness) / (c.tiles_down ?? 2)];
      const bed = (meta.printerBeds || {})[ctx.design.printer || "P1S"];
      form.row("Each tile", `${fmtG(roundTo(w))} x ${fmtG(roundTo(d))} mm`,
        bed ? `The ${ctx.design.printer || "P1S"}'s bed is ${bed[0]} x ${bed[1]}mm.` : "");
      form.add(form.check("Hangers", c.frame_hook !== false, (v) => set("frame_hook", v), {
        tip: "A keyhole in a block on the back of each top tile's top rim, to hang it on screws or nails with heads up " +
          "to 7mm across.",
      }));
    } else if (c.frame_type === "simple") {
      form.add(form.check("Hook hole", c.frame_hook !== false, (v) => set("frame_hook", v), {
        tip: "A keyhole in the back of the frame's top rail (the top of the picture), to hang it on a screw or nail " +
          "with a head up to 7mm across. The frame needs to be at least 12mm wide.",
      }));
    } else form.add(form.check("Turn buttons", c.frame_buttons !== false, (v) => set("frame_buttons", v), {
      tip: "Buttons screwed into the back of the frame (with 2.9mm self-tapping screws) that turn over the back to hold it " +
        "in. Untick them to hold it in some other way.",
    }));
  }
  if (!frame && !curved && meta.standFields) {
    // A stand (lib/stand.js): feet on one wall, for it to stand up on, leaning back.
    const titles = { stand: "Stands on", stand_tilt: "Leans back", stand_reach: "Feet reach back", stand_height: "Feet up the back",
      stand_width: "Feet width", stand_inset: "Feet in from ends" };
    const choices = { none: "nothing (no stand)", front: "its front wall", back: "its back wall", left: "its left wall",
      right: "its right wall" };
    for (const [name, , label, options] of meta.standFields) {
      if (options) {
        form.row(titles[name], form.combo(options.map((o) => [o, choices[o] || o]), c[name] || "none", (v) => set(name, v)), label);
        if (!c.stand || c.stand === "none") break;
        continue;
      }
      const [lo, hi, unit] = name === "stand_tilt" ? [0, 45, "deg"] : [name === "stand_inset" ? 0 : 1, 500, "mm"];
      form.row(`  ${titles[name]}`, form.spin(c[name], (v) => set(name, v), { lo, hi, step: name === "stand_tilt" ? 1 : 0.5, unit }), label);
    }
  }
  if (!frame && !curved) form.add(form.check("Bolted-together panels", !!c.panels, (v) => set("panels", v), {
    tip: "Make the base from a floor and four walls, printed flat and bolted together with M3 bolts, butt jointed " +
      "with fillets along the inside of the joints - so devices can be fitted to each panel before it goes together. The bolts go into blocks inside " +
      "the walls, which what's in the case is kept clear of. The lid stays one piece.",
  }));
  if (c.panels) {
    form.row("Bolts at most", form.spin(c.panel_bolt_spacing ?? 40, (v) => set("panel_bolt_spacing", v), { lo: 10, hi: 500 }),
      "How far apart the bolts along each joint can be (mm)");
    form.add(form.check("Nuts on the panels' bolts", !!c.panel_nuts, (v) => set("panel_nuts", v), {
      tip: "The bolts go into M3 nuts in sockets at the ends of their blocks. Untick it to screw them straight into " +
        "2.8mm holes in the blocks.",
    }));
  }
  if (frame) {
    // The picture's size: the window in the frame's front, its plate's edges
    // (the wall thickness out from the inside) less the lip over them. It's
    // kept as the case's minimum inside width and depth.
    const border = c.wall_thickness - (tiled ? 0 : c.frame_lip);
    const tip = tiled ? "The size of the picture, all its tiles together (mm)."
      : "The size of the picture you see, in the window in the frame's front (mm). It's bigger if what's on the back needs more room.";
    form.row("Picture width", form.spin(roundTo(c.width + 2 * border), (v) => set("min_width", Math.max(0, roundTo(v - 2 * border))),
      { lo: 10, hi: 2000, unit: "mm" }), tip);
    form.row("Picture height", form.spin(roundTo(c.depth + 2 * border), (v) => set("min_depth", Math.max(0, roundTo(v - 2 * border))),
      { lo: 10, hi: 2000, unit: "mm" }), tip);
    // (A case without decorations has none in its dict.)
    const top = (c.decorations || {}).top;
    const picture = top && top.image;
    form.buttons(button("Match the picture's shape", async () => {
      const size = await ctx.pictureSize(id, "top");
      if (size.problem) return ctx.message("Match the picture's shape", `Can't read the picture: ${size.problem}`);
      // The width kept; the height to suit: at zoom 1 the picture then fills the window.
      const height = ((c.width + 2 * border) * size.height) / size.width;
      set("min_depth", Math.max(0, roundTo(height - 2 * border)));
    }, { disabled: !(picture && picture.file) }));
    if (picture && picture.file && Math.abs(Math.sin((picture.angle * Math.PI) / 180)) > 1e-6) {
      form.note("(The picture is turned: this matches its shape as it is in the file, unturned.)");
    }
    const outside = 2 * (c.wall_thickness + meta.fitGap + c.frame_width);
    if (!tiled) form.row("Outside", `${fmtG(roundTo(c.width + outside))} x ${fmtG(roundTo(c.depth + outside))} mm`,
      "The frame's size, outside edge to outside edge.");
  } else {
    // Its own size, typed in (kept as its minimums: it still grows if what's in it needs more room).
    form.add(form.check("Size set by hand", !!c.own_size, async (v) => {
      if (v) {
        // (Starting from the size it is now.)
        await set("min_width", curved ? Math.ceil(across[0] * 10 - 1e-6) / 10 : c.width);
        await set("min_depth", curved ? Math.ceil(across[1] * 10 - 1e-6) / 10 : c.depth);
      }
      return set("own_size", v);
    }, { tip: "Give this case a width and depth of its own, typed in - for an empty box, or one bigger than what's in it " +
      "needs. Otherwise every case gets the width and depth the largest one needs." }));
    if (curved && c.own_size) {
      const tip = `This case's inside ${round ? "diameter" : "size across the oval"} (mm). If what's placed in it needs ` +
        "more room, it's made bigger.";
      if (round) {
        form.row("Inside diameter", form.spin(tenth(across[0]), async (v) => { await set("min_width", v); return set("min_depth", v); },
          { lo: 1, hi: 2000 }), tip);
      } else {
        form.row("Inside width", form.spin(tenth(across[0]), (v) => set("min_width", v), { lo: 1, hi: 2000 }), tip);
        form.row("Inside depth", form.spin(tenth(across[1]), (v) => set("min_depth", v), { lo: 1, hi: 2000 }), tip);
      }
      if (across[0] > c.min_width + 0.01 || across[1] > (round ? c.min_width : c.min_depth) + 0.01) {
        form.note(`(Bigger than set: what's in it needs ${round ? `${fmtG(tenth(across[0]))}mm across` : `${fmtG(tenth(across[0]))} x ${fmtG(tenth(across[1]))}mm`}.)`);
      }
    } else if (curved) {
      form.row(round ? "Inside diameter" : "Inside width x depth", round ? `${fmtG(tenth(across[0]))} mm`
        : `${fmtG(tenth(across[0]))} x ${fmtG(tenth(across[1]))} mm`,
        "Worked out from what's placed in it: the curve round the rectangle it needs (" +
        `${fmtG(tenth(c.width))} x ${fmtG(tenth(c.depth))}mm).`);
    } else if (c.own_size) {
      const tip = "This case's inside size (mm). If what's placed in it needs more room, it's made bigger.";
      form.row("Inside width", form.spin(c.width, (v) => set("min_width", v), { lo: 1, hi: 2000 }), tip);
      form.row("Inside depth", form.spin(c.depth, (v) => set("min_depth", v), { lo: 1, hi: 2000 }), tip);
      if (c.width > c.min_width + 1e-6 || c.depth > c.min_depth + 1e-6) {
        form.note(`(Bigger than set: what's in it needs ${fmtG(c.width)} x ${fmtG(c.depth)}mm.)`);
      }
    } else {
      form.row("Inside width x depth", `${fmtG(c.width)} x ${fmtG(c.depth)} mm`,
        "Worked out from what's placed in it: every case gets the width and depth the largest one needs, or the largest minimum.");
    }
  }
  // (A frame's parts are its back, picture and frame.)
  const frameLabels = {
    height: "Space behind the picture (mm)", wall_thickness: "Back's wall thickness (mm)", base_thickness: "Back thickness (mm)",
    lid_thickness: "Picture's plate thickness (mm)", edge: "Edge: the size of the frame's bevel or rounding (mm)",
  };
  for (let [name, , label] of meta.caseFields.slice(1)) {
    if (name === "width" || name === "depth") continue;
    if (frame && (name === "lid_height" || name === "join_drop")) continue; // (no skirt on a frame's plate)
    if ((frame || c.own_size) && (name === "min_width" || name === "min_depth")) continue; // (set as the picture's, or the case's, size, above)
    // (A Round or Oval case's minimums are across its curve; a Round one's one diameter.)
    if (curved && name === "min_depth" && round) continue;
    if (curved && name === "min_width") label = round ? "Minimum inside diameter (mm); 0 = just fit what's placed in it"
      : "Minimum inside width, across the oval (mm); 0 = just fit what's placed in it";
    if (curved && name === "min_depth") label = "Minimum inside depth, across the oval (mm); 0 = just fit what's placed in it";
    // Only Rounded and Bevelled cases, and frames that aren't flat, have shaped edges.
    if (name === "edge" && !meta.edgeStyles.includes(c.style) && !(frame && c.frame_profile !== "flat")) continue;
    // (A tiled artwork is only its plate and the rims behind it: nothing else's size counts.)
    if (tiled && ["wall_thickness", "base_thickness", "edge"].includes(name)) continue;
    if (frame && frameLabels[name]) label = frameLabels[name];
    if (tiled && name === "height") label = "Depth of the tiles' rims behind the picture (mm)";
    if (name === "height" && !tiled) {
      const tip = "Worked out from what's in it: room for what's on its walls, and for what stands on its floor and hangs " +
        "from its lid, with a little to spare";
      form.add(form.check("Fit height to what's in it", c.fit_height, (v) => set("fit_height", v), { tip }));
      if (c.fit_height) {
        form.row("Inside height", `${fmtG(c.height)} mm`, tip);
        continue;
      }
    }
    const minimum = meta.minimums.includes(name);
    form.row(name === "edge" ? "Edge" : label.split(" (mm)")[0], form.spin(c[name], (v) => set(name, v),
      { lo: minimum ? 0 : 0.5, hi: 2000 }), label);
  }
  if (!frame && !c.own_size && !curved) {
    form.note("Width and depth follow what's placed in the cases (all cases but picture frames, and those sized by hand, share them); " +
      "a minimum of 0 means just fit it.");
  }
  const driver = ctx.design.hinges.find((h) => h.cases[1] === id);
  if (driver) form.note(`Placed by hinge ${driver.id} (see its open angle).`);
  else {
    ["X", "Y", "Z"].forEach((axis, i) => {
      form.row(`Position ${axis}`, form.spin(c.position[i], (v) => ctx.change({ op: "set_case_position", id, axis: i, value: v }, false)));
    });
    form.row("Rotation", form.spin(c.rotation, (v) => set("rotation", v, false), { lo: -360, hi: 360, step: 90, unit: "deg" }));
  }
  const parts = tiled ? Array.from({ length: (c.tiles_across ?? 2) * (c.tiles_down ?? 2) },
    (_, i) => `tile_${Math.floor(i / (c.tiles_across ?? 2)) + 1}_${(i % (c.tiles_across ?? 2)) + 1}`)
    : frame && c.frame_type === "simple" ? ["frame", "picture"]
    : frame ? ["back", "picture", "frame", ...(c.frame_buttons !== false ? ["buttons"] : [])]
    : [...(c.panels ? ["floor", "front", "back", "left", "right"] : ["base"]), "lid"];
  form.note(`Parts: ${parts.map((p) => `${id}.${p}`).join(", ")}`);
  // (Nothing goes on a tiled artwork but its picture.)
  if (!tiled) form.buttons(button("Add device to this case...", () => ctx.addPlacementDialog("device")),
    button("Add subassembly to this case...", () => ctx.addPlacementDialog("subassembly"), { disabled: !meta.subassemblies.length }));
  // (A frame's sides are covered by its frame.)
  if (!frame) decorationProps(form, ctx, id, "around", "outside");
}

function hingeProps(form, ctx, h) {
  const { meta } = ctx;
  const id = h.id;
  const set = (field, value) => ctx.change({ op: "set", kind: "hinge", id, field, value }, false);
  form.heading(`Hinge ${id}`);
  form.row("Id", form.line(id, (t) => ctx.rename(id, t)));
  const ids = ctx.design.cases.map((c) => c.id);
  ["Fixed case", "Hinged case"].forEach((label, i) => {
    form.row(label, form.combo(ids, h.cases[i], (v) => ctx.change({ op: "set_hinge_case", id, index: i, value: v })));
  });
  form.row("Edge", form.combo(meta.edges, h.edge, (v) => set("edge", v)));
  form.row("Open angle", form.spin(h.open_angle, (v) => set("open_angle", v), { lo: 0, hi: 180, step: 5, unit: "deg" }));
  form.row("Hinge margin", form.spin(h.margin, (v) => set("margin", v), { lo: 0, hi: 1000 }),
    "Distance from each end of the case's outside edge to the hinge - keeps the hinge clear of rounded corners");
  form.row("Length", `${(ctx.view.hingeLengths[id] ?? 0).toFixed(1)} mm`);
  for (const [name, , label] of meta.hingeFields.slice(3)) {
    if (name === "knuckles") {
      form.row("Knuckles", form.spin(h.knuckles, (v) => set("knuckles", Math.trunc(v)), { lo: 0, hi: 51, step: 2, decimals: 0, unit: "", zero: "auto" }), label);
    } else if (name === "cable_gap") {
      form.row("Cable gap", form.spin(h.cable_gap, (v) => set("cable_gap", v), { lo: 0, hi: 500, zero: "none" }),
        "Leave this much of the middle of the hinge free for a ribbon cable between the two cases");
    } else if (name === "bolt_head_diameter") {
      form.row("Bolt head diameter", form.spin(h.bolt_head_diameter, (v) => set("bolt_head_diameter", v), { lo: 0, hi: 50, step: 0.5, zero: "none" }),
        "The heads of the bolts in the ends of the hinge; the lids get slots, round over the head and open at the edge, so they fit down over them");
    } else if (name === "pin_inner_diameter") {
      form.row("Pin hole in the innermost knuckle", form.spin(h.pin_inner_diameter, (v) => set("pin_inner_diameter", v), { lo: 0, hi: 50, step: 0.1, zero: "off" }),
        "Bolts from each end screw into the innermost knuckle (beside the cable gap, or the middle one), which gets this hole; every other knuckle gets the turning hole, so the hinge pivots on the bolts");
    } else if (name === "open_limit") {
      form.row("Stops opening at", form.spin(h.open_limit, (v) => set("open_limit", v), { lo: 0, hi: 179, step: 5, unit: "deg", zero: "none" }),
        "Wedges on the back of both cases meet at this angle, so the hinge can't open further");
    } else if (name === "cable_cover") {
      form.row("Cable cover", form.check("", h.cable_cover, (v) => set("cable_cover", v), {
        disabled: !(h.cable_gap > 0),
        tip: `Hide the back of the cable gap with a two-part cover (the hinge can then open to ${fmtG(meta.coverOpenLimit)} degrees)`,
      }));
    } else {
      form.row(label.replace(" (mm)", ""), form.spin(h[name], (v) => set(name, v), { lo: name === "gap" ? 0 : 0.1, hi: 500, step: 0.1 }), label);
    }
  }
}

function placementProps(form, ctx, id) {
  const { meta, view } = ctx;
  const all = [...ctx.design.devices, ...ctx.design.subassemblies];
  const spec = all.find((d) => d.id === id);
  const pv = view.placements.find((p) => p.id === id);
  const type = meta.types[spec.type];
  const set = (field, value, rebuild = true) => ctx.change({ op: "set", kind: "placement", id, field, value }, rebuild);
  form.heading(`${id} - ${type.kind}: ${type.displayName}`);
  if (type.description) form.note(type.description);
  form.row("Id", form.line(id, (t) => ctx.rename(id, t)));
  form.row("Case", form.combo(ctx.design.cases.map((c) => c.id), spec.case, (v) => set("case", v)));
  form.row("Surface", form.combo(meta.surfaces, spec.surface, (v) => ctx.change({ op: "set_surface", id, surface: v })));
  form.row("Inside or outside", form.combo(meta.mounts, spec.mount, (v) => set("mount", v)));
  form.row("X (u)", form.spin(spec.x, (v) => ctx.change({ op: "set_position", id, axis: "x", value: v }), { step: SNAP, key: "x" }));
  form.row("Y (v)", form.spin(spec.y, (v) => ctx.change({ op: "set_position", id, axis: "y", value: v }), { step: SNAP, key: "y" }));
  const rotation = form.combo(meta.rotations, spec.rotation, (v) => set("rotation", Number(v), false));
  form.widgets.rotation = rotation;
  form.row("Rotation", rotation);
  const sticks = el("div", { class: "checks" });
  for (const side of meta.stickSides[spec.surface]) {
    sticks.append(form.check(side, spec.stick.includes(side), (on) => ctx.change({ op: "set_stick", id, side, on }),
      { tip: `Keep its distance from the ${side} side when the case is resized` }));
  }
  form.row("Stick to", sticks);
  const [rw, rd] = pv.footprint.map((v) => roundHalfEven(v, 1));
  form.note(`Footprint ${fmtG(rw)} x ${fmtG(rd)} mm on a ${fmtG(pv.surfaceSize[0])} x ${fmtG(pv.surfaceSize[1])} mm surface. X/Y is ` +
    "the footprint's corner, measured across the surface as seen from the side it is on.");

  // The margins for the four sides next to its surface, in the same order
  // and with the same names as Stick to; the recess's size across and up the
  // surface, named after the sides it runs between.
  const sides = meta.surfaceSides[`${spec.surface}|${spec.mount}`];
  const pairs = [["left", "right"], ["front", "back"], ["bottom", "top"]];
  const between = {};
  for (const d of ["u", "v"]) between[d] = pairs.find((p) => p[0] in sides && sides[p[0]][0] === d).join("-");
  const labels = {};
  for (const side of Object.keys(sides)) labels[`margin_${side}`] = `${side[0].toUpperCase()}${side.slice(1)} margin`;
  Object.assign(labels, {
    recess_width: `Recess margin (${between.u})`, recess_height: `Recess margin (${between.v})`, recess_hole: "Cable hole diameter",
    recess_hole_across: `Cable hole offset (${between.u})`, recess_hole_up: `Cable hole offset (${between.v})`,
  });
  const sections = [
    ["Margins", meta.stickSides[spec.surface].map((side) => [`margin_${side}`, type.commonParams[`margin_${side}`]]), true],
    ["Recess", type.recessParams.map((k) => [k, type.commonParams[k]]), true],
    // (A stamp's text and picture are shown as a decoration's, below.)
    ["Settings", type.stamp ? type.deviceParams.filter(([n]) => !/^(text|picture)_/.test(n)) : type.deviceParams, false],
  ];
  for (const [heading, params, changesFootprint] of sections) {
    if (!params.length) continue;
    form.heading(heading);
    if (heading === "Margins") form.note("Space between it and each side of the case. Stuck to a side, it sits that far from it.");
    for (const [name, param] of params) {
      const [dflt, label, choices] = param;
      // A margin or a choice (a subassembly's mounting, say) can change the
      // footprint, so the panel's footprint note needs redoing too.
      const rebuild = changesFootprint || Boolean(choices);
      const current = name in spec.params ? spec.params[name] : dflt;
      const setParam = (v) => ctx.change({ op: "set_param", id, name, value: v }, rebuild);
      let widget;
      if (choices) widget = form.combo(choices, current, setParam);
      else if (typeof dflt === "string") widget = form.line(current, setParam);
      else {
        // The recess depth goes down into the case: negative.
        const [lo, hi] = { recess_depth: [-1000, 0], recess_hole_across: [-1000, 1000], recess_hole_up: [-1000, 1000], angle: [-360, 360] }[name] || [0, 1000];
        // (A count goes up in ones.)
        const count = ["fans", "rows", "columns"].includes(name);
        widget = form.spin(current, setParam, { lo, hi: name === "fans" ? 20 : hi, step: count ? 1 : 0.5 });
      }
      form.row(labels[name] || paramLabel(name), widget, label);
      if (!name.startsWith("margin_")) form.note(label);
    }
  }

  if (type.stamp) stampProps(form, ctx, spec);

  if (pv.cuts.length) {
    form.heading(spec.kind === "subassembly" || type.kind === "subassembly" ? "Cutouts" : "Connector cuts");
    form.note(`Each opening this ${type.kind} needs. Untick any you don't want cut.`);
    for (const cut of pv.cuts) {
      form.add(form.check(`${cut.name} - ${cut.description}`, cut.enabled,
        (on) => ctx.change({ op: "set_cut", id, name: cut.name, on })));
    }
    form.note("Connector cuts are cut from these parts once the design is assembled:");
    form.add(form.check(`Both parts of ${spec.case} (default)`, spec.connector_cut_targets === null,
      (on) => ctx.change({ op: "set_cut_default", id, on })));
    const targets = pv.targets;
    const box = el("div", { class: "indent" });
    for (const part of view.partIds) {
      box.append(form.check(part, targets.includes(part), (on) => ctx.change({ op: "set_cut_target", id, part, on }),
        { disabled: spec.connector_cut_targets === null }));
    }
    form.add(box);
  }
  form.buttons(button("Rotate 90", () => ctx.rotate(id)), button("Delete", () => ctx.deleteSelected()),
    button("Save template...", () => ctx.saveTemplate(id)));
}

function surfaceProps(form, ctx, caseId, name, mount) {
  const { meta, view } = ctx;
  const c = view.cases.find((x) => x.id === caseId);
  const s = c.surfaces.find((x) => x.name === name && x.mount === mount);
  form.heading(`${caseId}: ${name} surface, ${mount}`);
  if (!s) {
    form.note("This case is round or oval: nothing goes on its curved wall. Use its floor or its lid.");
    return;
  }
  form.note(`${fmtG(s.width)} x ${fmtG(s.height)} mm, ${fmtG(s.thickness)} mm thick, on part ${s.part}.`);
  // What's on it, either side - devices go inside whichever side was clicked.
  const here = view.placements.filter((p) => p.case === caseId && p.surface === name)
    .sort((p, q) => (p.mount === mount ? 0 : 1) - (q.mount === mount ? 0 : 1) || p.id.localeCompare(q.id));
  form.heading("On this surface");
  if (!here.length) form.note("Nothing yet.");
  else {
    form.add(el("div", { class: "placed" }, here.map((p) => {
      const type = meta.types[p.type];
      return el("button", { type: "button", class: "placed-item", title: `Select ${p.id}`, onclick: () => ctx.select(["placement", p.id]) },
        el("span", { class: "placed-id" }, p.id),
        el("span", { class: "placed-type" }, `${type ? type.displayName : p.type}, ${p.mount}`));
    })));
  }
  form.heading("Add");
  for (const kind of ["device", "subassembly"]) {
    const names = kind === "device" ? meta.devices : meta.subassemblies;
    if (!names.length) continue;
    const choice = typeSelect(meta, names);
    form.row(kind[0].toUpperCase() + kind.slice(1), choice);
    // (A device goes on its own side of the surface - inside, mostly; a subassembly on this one.)
    form.buttons(button(`Add ${kind} here`, () => ctx.addPlacement(choice.value, caseId, name,
      (kind === "device" && meta.types[choice.value].defaultMount) || mount, null, null, mount)));
  }
  form.note("Tip: right-clicking the surface adds a device or subassembly where you clicked.");
  decorationProps(form, ctx, caseId, name, mount);
}

/** Text and a picture engraved into this surface's outside face. */
function decorationProps(form, ctx, caseId, name, mount) {
  const c = ctx.design.cases.find((x) => x.id === caseId);
  if (name === "around") {
    const curvedCase = (ctx.meta.curvedStyles || []).includes(c.style);
    form.heading(curvedCase ? "Band round the wall" : "Band round the walls");
    if (curvedCase) {
      form.note("Text and a picture engraved in a band right round the outside of the curved wall, each optionally inlaid " +
        "in other colours. They're centred on the side chosen below, and the band's two ends meet on the side opposite it; " +
        "Across moves them round the case (to the right, as seen from outside).");
    } else {
      form.note("Text and a picture engraved in a band right round the outside of the walls, carrying on round the corners, " +
        "each optionally inlaid in other colours. They're centred on the middle of the wall chosen below, and the band's two " +
        "ends meet in the middle of the wall opposite it; Across moves them round the case (to the right, as seen from " +
        "outside). The band is on top of the walls' own decorations.");
    }
    form.row("Centred on", form.combo(["front", "right", "back", "left"], c.band_centre || "front",
      (v) => ctx.change({ op: "set", kind: "case", id: caseId, field: "band_centre", value: v })),
      "The wall the band's text and picture are centred on: a picture fitted right round the case has its middle there, " +
      "and its left and right edges meet in the middle of the wall opposite");
  } else {
    form.heading("Decoration");
    form.note(`Text and a picture engraved into the ${name}'s outside face${mount === "outside" ? "" : " (whichever side you clicked)"}, ` +
      "each optionally inlaid in other colours. The text is cut first; the picture fills the rest of the face.");
  }
  const layers = (c.decorations || {})[name] || {};
  const defaults = (kind) => Object.fromEntries(ctx.meta.decorationFields[kind].map((f) => [f[0], f[1]]));
  for (const [kind, title] of [["text", "Text"], ["image", "Picture"]]) {
    form.add(form.check(title, kind in layers, (on) => ctx.change({ op: "decoration_toggle", case: caseId, surface: name, kind, on })));
    if (!(kind in layers)) continue;
    // The file holds only what differs from the defaults.
    const settings = { ...defaults(kind), ...layers[kind] };
    layerFields(form, ctx, kind, settings,
      (fieldName, v) => ctx.change({ op: "decoration_set", case: caseId, surface: name, kind, field: fieldName, value: v }),
      [caseId, name], () => ctx.picturePreview({ case: caseId, surface: name }));
  }
}

/** A stamp's text and picture: the same settings as a decoration's, kept
in its parameters as text_<setting> and picture_<setting>. */
function stampProps(form, ctx, spec) {
  for (const [kind, title, prefix, note] of [["text", "Text", "text_", "Leave the text empty for none."],
    ["image", "Picture", "picture_", "Leave the file empty for none."]]) {
    form.heading(title);
    form.note(note);
    const settings = {};
    for (const [name, dflt] of ctx.meta.decorationFields[kind]) settings[name] = prefix + name in spec.params ? spec.params[prefix + name] : dflt;
    layerFields(form, ctx, kind, settings, (name, value) => ctx.change({ op: "set_param", id: spec.id, name: prefix + name, value }),
      [spec.id], () => ctx.picturePreview({ placement: spec.id }));
  }
}

/** The settings of a decoration's text or picture (`kind`), or a stamp's:
`set(field, value)` changes one; a picture's colours are shown, from
`preview()` (remembered by `owner` and the settings). */
function layerFields(form, ctx, kind, settings, set, owner, preview) {
  for (const field of ctx.meta.decorationFields[kind]) {
    const [fieldName, dflt, label, choices] = field;
    // (Shown with the picture's colours, below.)
    if (fieldName === "palette" || fieldName === "mapping") continue;
    // (Only an outline is drawn in one colour, from a threshold: the others' colours are the picture's own.)
    if (kind === "image" && ["colour", "threshold", "invert"].includes(fieldName) && settings.style !== "outline") continue;
    // (A poster's colours are its own, however many: Colours doesn't count.)
    if (kind === "image" && fieldName === "colours" && settings.poster) continue;
    // (Nor does Match, if the poster's matched to filaments already.)
    if (kind === "image" && fieldName === "match" && settings.poster &&
      (ctx.posters || []).some((p) => p.name === settings.poster && p.filaments !== null)) continue;
    const value = settings[fieldName];
    const setValue = (v) => set(fieldName, v);
    let widget;
    if (choices) {
      widget = form.combo(choices, value, async (v) => {
        // (A pattern's tiles show the case between them: the picture's lightest colour left out.)
        if (fieldName === "style" && v === "pattern" && settings.leave_out === "none") await set("leave_out", "lightest");
        return setValue(v);
      });
    }
    else if (typeof dflt === "string") {
      widget = form.line(value, setValue);
      if (fieldName === "file") {
        const line = widget;
        widget = [line, button("Browse...", async () => {
          const chosen = await ctx.browsePicture(line.value);
          if (!chosen) return;
          // (A new picture is printed in the design's palette.)
          const palette = paletteColours(ctx);
          if (kind === "image" && !settings.file && !settings.palette && palette.length) await set("palette", palette.join(" "));
          setValue(chosen);
        })];
      } else if (fieldName === "poster") {
        // (A poster colours a picture in patches - it's best filled, and an outline has no colours.)
        widget = posterWidget(form, ctx, settings, value, async (v) => {
          if (v && settings.style === "outline") await set("style", "fill");
          return setValue(v);
        });
      } else if (fieldName === "colour") {
        // (The palette's colours, to pick from.)
        const pick = paletteColours(ctx).map((c, i) => {
          const b = el("button", { type: "button", class: `swatch pick${c === String(value).toLowerCase() ? " chosen" : ""}`,
            style: `background:${c}`, title: `Filament ${i + 1}: ${c}` });
          b.addEventListener("click", () => setValue(c));
          return b;
        });
        if (pick.length) widget = [widget, el("span", { class: "picks" }, ...pick)];
      } else if (fieldName === "tile_colours") {
        tileColours(form, ctx, value, setValue, label);
        continue;
      }
    } else {
      let [lo, hi, step, decimals] = DECORATION_SPINS[fieldName] || [0, 1000, 0.5, 1];
      // (No more colours than the palette has filaments for the printer - and one more if one's left out.)
      if (fieldName === "colours" && paletteColours(ctx).length) hi = paletteColours(ctx).length + (settings.leave_out === "none" ? 0 : 1);
      const unit = ["angle", "tile_angle"].includes(fieldName) ? "deg"
        : ["across", "up", "size", "depth", "gap", "line_width", "detail", "clearance", "tile_size", "tile_gap"].includes(fieldName) ? "mm" : "";
      widget = form.spin(value, setValue, { lo, hi, step, decimals, unit });
    }
    form.row(`  ${paramLabel(fieldName)}`, widget, label);
  }
  if (kind === "image" && settings.style !== "outline" && settings.file) pictureColours(form, ctx, owner, settings, set, preview);
}

const NO_POSTER = "(none)";

/** A picture's poster (lib/poster.js): chosen from the posters folder's, and
(in the web version) made or changed in the poster maker, on this picture -
used here when it's saved. */
function posterWidget(form, ctx, settings, value, setValue) {
  const names = (ctx.posters || []).map((p) => p.name);
  if (value && !names.includes(value)) names.push(value);
  const combo = form.combo([[NO_POSTER, NO_POSTER], ...names.map((n) => [n, n])], value || NO_POSTER,
    (v) => setValue(v === NO_POSTER ? "" : v));
  if (!ctx.posterise) return combo;
  const make = button(value ? "Edit..." : "New...", () => ctx.posterise(settings.file, value || null, (name) => setValue(name)),
    { cls: "small", disabled: !settings.file });
  make.title = value ? `Change the poster ${value} in the poster maker, on this picture (every picture it colours changes)`
    : "Make a poster for this picture in the poster maker: a few flat colours picked out by clicking on it";
  return [combo, make];
}

/** A pattern's tile colours (`value`, hex colours separated by spaces): the
list in order as swatches (click one to take it out), the palette's
colours and a colour picker to add to it, and the list as text to type in.
`setValue(text)` changes it; `tip` is the field's description. */
function tileColours(form, ctx, value, setValue, tip) {
  const listed = String(value).split(/[\s,;]+/).filter(Boolean);
  const palette = paletteColours(ctx);
  const filament = (c) => {
    const i = palette.indexOf(c.toLowerCase());
    return i < 0 ? "" : ` (filament ${i + 1})`;
  };
  const add = (c) => setValue([...listed, c].join(" "));
  const chosen = listed.map((c, i) => {
    const b = el("button", { type: "button", class: "swatch pick", style: `background:${c}`,
      title: `Tile colour ${i + 1}: ${c}${filament(c)} - click to take it out` });
    b.addEventListener("click", () => setValue(listed.filter((_, j) => j !== i).join(" ")));
    return b;
  });
  form.row("  Tile colours", [
    chosen.length ? el("span", { class: "picks tile-list" }, ...chosen) : el("span", { class: "unit" }, "the picture's own"),
    button("Clear", () => setValue(""), { cls: "small", disabled: !listed.length }),
  ], tip);
  const picks = palette.map((c, i) => {
    const b = el("button", { type: "button", class: "swatch pick", style: `background:${c}`, title: `Add filament ${i + 1}: ${c}` });
    b.addEventListener("click", () => add(c));
    return b;
  });
  const other = el("input", { type: "color", value: listed.length ? listed[listed.length - 1] : "#808080",
    title: "Add another colour (not one of the palette's)" });
  other.addEventListener("change", () => add(other.value));
  form.row("    Add", [el("span", { class: "picks" }, ...picks), other],
    "Click a filament's colour, or choose another, to add it to the end of the list");
  const text = form.line(listed.join(" "), setValue);
  text.title = "The tile colours as hex values (e.g. #c03030 #2050c0), separated by spaces - type or paste them here";
  form.add(el("div", { class: "tile-text" }, text));
}

// The last few colour previews, by what they were made from, so the panel
// shows them straight away when it's redrawn.
const previews = new Map();

/** Forget the colour previews (a picture's file has changed). */
export function forgetPreviews() {
  previews.clear();
}

/** A canvas showing a {width, height, rgba} picture (RGBA, in base64). */
function canvasOf(picture, cls) {
  const canvas = el("canvas", { class: cls, width: picture.width, height: picture.height });
  const bytes = Uint8ClampedArray.from(atob(picture.rgba), (c) => c.charCodeAt(0));
  canvas.getContext("2d").putImageData(new ImageData(bytes, picture.width, picture.height), 0, 0);
  return canvas;
}

function swatch(colour, title = colour) {
  return el("span", { class: "swatch", style: `background:${colour}`, title });
}

/** A picture's colours: the picture and how it'll be printed side by side,
the filaments (the palette), and which filament each of the picture's
colours is printed in (the mapping). `set(field, value)` changes a setting. */
function pictureColours(form, ctx, owner, settings, set, preview) {
  form.heading("Picture colours");
  const box = el("div", { class: "colours" });
  form.add(box);
  const key = JSON.stringify([owner, settings]);
  const show = (answer) => {
    if (!answer.preview) {
      box.replaceChildren(el("div", { class: "note" }, answer.problem ? `Can't show its colours: ${answer.problem}` : ""));
      return;
    }
    box.replaceChildren(...colourWidgets(answer.preview, ctx, settings, set));
  };
  if (previews.has(key)) {
    show(previews.get(key));
    return;
  }
  box.replaceChildren(el("div", { class: "note" }, "Working out its colours..."));
  preview().then((answer) => {
    if (previews.size > 20) previews.clear();
    previews.set(key, answer);
    show(answer);
  }, (e) => show({ preview: null, problem: e.message }));
}

function colourWidgets(p, ctx, settings, set) {
  const out = [];
  out.push(el("div", { class: "colour-preview" },
    el("figure", {}, canvasOf(p.original, "picture"), el("figcaption", {}, "The picture")),
    el("figure", {}, canvasOf(p.result, "printed"), el("figcaption", {}, "Printed (checks: left out)"))));

  if (p.posterFilaments !== null && p.posterFilaments !== undefined) {
    // The poster's filaments: chosen in the poster maker.
    out.push(el("div", { class: "note" }, `Filaments: the poster ${settings.poster}'s (${p.posterFilaments}) - it's printed as the poster ` +
      "maker shows it. Edit the poster to change which filament a colour's printed in."),
    el("div", { class: "filaments" }, p.filaments.map((c, i) => el("span", { class: "filament" }, el("b", {}, String(i + 1)), swatch(c)))));
    out.push(...mappingTable(p, set, true));
    return out;
  }

  // The filaments: the palette, or (with none) the picture's own colours.
  const palette = String(settings.palette || "").split(/[\s,;]+/).filter(Boolean);
  const setPalette = (colours) => set("palette", colours.join(" "));
  out.push(el("div", { class: "note" }, palette.length
    ? "Filaments (the palette): each of the picture's colours is printed in the nearest, unless you choose otherwise below."
    : "Filaments: each of the picture's colours in a filament of its own. Use a palette to print it in the filaments you have, " +
      "or take them from a Bambu Studio project (From a 3MF...)."));
  const filaments = el("div", { class: "filaments" });
  if (palette.length) {
    palette.forEach((c, i) => {
      const input = el("input", { type: "color", value: /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#000000", title: `Filament ${i + 1}` });
      input.addEventListener("change", () => setPalette(palette.map((x, j) => (j === i ? input.value : x))));
      // (Taking one out renumbers those after it, so the mapping starts again.)
      const remove = button("×", async () => {
        if (settings.mapping) await set("mapping", "");
        await setPalette(palette.filter((_, j) => j !== i));
      }, { cls: "small" });
      remove.title = `Remove filament ${i + 1}`;
      filaments.append(el("span", { class: "filament" }, el("b", {}, String(i + 1)), input, remove));
    });
    const designPalette = paletteColours(ctx);
    if (designPalette.length && designPalette.join(" ") !== palette.join(" ")) {
      const use = button("Design's palette", async () => {
        if (settings.mapping) await set("mapping", "");
        await setPalette(designPalette);
      }, { cls: "small" });
      use.title = `Use the design's palette (${ctx.design.palette.name}): ${designPalette.join(" ")}`;
      filaments.append(use);
    }
    filaments.append(button("+", () => setPalette([...palette, "#808080"]), { cls: "small", disabled: palette.length >= printerSlots(ctx) }),
      button("No palette", async () => {
        if (settings.mapping) await set("mapping", "");
        await set("palette", "");
      }, { cls: "small" }));
  } else {
    p.filaments.forEach((c, i) => filaments.append(el("span", { class: "filament" }, el("b", {}, String(i + 1)), swatch(c))));
    const designPalette = paletteColours(ctx);
    filaments.append(button("Use a palette", () => setPalette(designPalette.length ? designPalette : p.found), { cls: "small" }));
  }
  // The filaments a Bambu Studio project is set up with, each colour then
  // printed in its slot there (the filament setting: 1 2 3 ...).
  const from3mf = button("From a 3MF...", async () => {
    const found = await ctx.loadFilaments();
    if (!found) return;
    if (settings.mapping) await set("mapping", "");
    await set("palette", found.map((f) => f.colour).join(" "));
    await set("filament", found.map((_, i) => String(i + 1)).join(" "));
    // (Each pixel in the filament that looks nearest it.)
    if (settings.match !== "pixels") await set("match", "pixels");
  }, { cls: "small" });
  from3mf.title = "Use the filaments a Bambu Studio project (.3mf) is set up with: the picture's colours are printed in the " +
    "nearest, each in its slot there";
  filaments.append(from3mf);
  out.push(filaments);

  out.push(...mappingTable(p, set));
  return out;
}

/** The mapping: each of the picture's colours to a filament (or, `leaveOutOnly`,
just whether to leave it out). */
function mappingTable(p, set, leaveOutOnly = false) {
  const entries = p.found.map((_, i) => (p.explicit[i] ? (p.assign[i] < 0 ? "-" : String(p.assign[i] + 1)) : "*"));
  const setEntry = (i, v) => {
    const next = entries.map((e, j) => (j === i ? v : e));
    while (next.length && next[next.length - 1] === "*") next.pop();
    set("mapping", next.join(" "));
  };
  const table = el("div", { class: "mapping" });
  p.found.forEach((c, i) => {
    const to = p.assign[i];
    const options = [["*", p.explicit[i] ? "Default" : to < 0 ? "Default (left out)" : `Default (${to + 1})`],
      ...(leaveOutOnly ? [] : p.filaments.map((f, j) => [String(j + 1), `${j + 1}  ${f}`])), ["-", "Leave out"]];
    const select = el("select");
    for (const [value, text] of options) {
      const option = el("option", { value }, text);
      if (value === entries[i]) option.selected = true;
      select.append(option);
    }
    select.addEventListener("change", () => setEntry(i, select.value));
    table.append(el("div", { class: "map-row" }, swatch(c, `The picture's colour ${i + 1}: ${c}`), el("span", {}, "→"), select,
      to < 0 ? el("span", { class: "swatch left-out", title: "Left out" }) : swatch(p.filaments[to], `Filament ${to + 1}: ${p.filaments[to]}`)));
  });
  return [el("div", { class: "note" }, "The picture's colours, darkest first, and the filament each is printed in:"), table];
}

