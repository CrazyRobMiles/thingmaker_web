// The poster maker: a poster's settings (lib/poster.js) - the few flat
// colours a picture's printed in, picked out by clicking on it - made or
// changed on a picture from the thingmaker folder, and kept in its posters
// folder as NAME.json, for any picture decoration to be coloured by.
//
// It's a workspace over the whole of the web version's editor (open()),
// loaded only when it's first opened. Everything it holds - the picture, the
// poster worked out from it, its canvases and its page - is let go when it's
// closed, so the editor's no bigger for having had it open.
import * as filaments from "/lib/filaments.js";
import * as poster from "/lib/poster.js";

// The editor's dialogs (public/js/dialogs.js), given to open(): this imports
// nothing of the editor's, so the bundle puts none of the editor in a chunk
// shared with it.
let dialogs = null;
let el = null;

const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp"];
const WIDTHS = [400, 600, 800, 1200, 1600];
// (The picture's kept no wider than this: a poster's never worked out wider,
// and a phone's photo can be 6000 pixels across, 150 MB once it's decoded.)
const MAX_WIDTH = Math.max(...WIDTHS);
const FALLBACK_PALETTE = ["#f0f0f0", "#202020", "#c03030", "#2050c0", "#f0c020", "#30a040", "#ff6a13", "#808080"];

let root = null; // the workspace's page, while it's open
const $ = (s) => root.querySelector(s);
let pictureCanvas = null;
let posterCanvas = null;

const fresh = () => ({
  folder: null, // {handle, name}
  getFolder: null, // the folder, from the editor: () => Promise of {handle, name}
  onSaved: null, // what the editor does with a poster when it's saved: (name, filaments) => Promise
  close: null, // closes the workspace
  bitmap: null, // the picture, full size
  picture: null, // the picture's path in the folder
  name: null, // the poster's name, once it's been saved (or opened)
  recipe: poster.recipe(),
  image: null, // the picture at the recipe's width (RGB)
  soft: null, // ... softened as the recipe says: {sigma, image}
  result: null,
  selected: -1,
  picking: -1, // the colour whose sample the next click on the picture takes again (Resample), or -1
  undo: [], // the poster as it was before each change: JSON of {recipe, selected}
  redo: [],
  dirty: false,
  palette: FALLBACK_PALETTE,
  palettes: [], // the palettes in the palettes folder: [{name, colours: [{colour, type, name}]}...]
  design: () => null, // the palette of the design in the editor, as its printer can print it: {name, colours}, or null
});
let state = fresh();

function status(text, flash = false) {
  const s = $("#pm-status");
  s.textContent = text;
  s.classList.toggle("flash", flash);
}

// -- the folder --

/** The handle of the file at `path` (folders separated by /) in the folder, or null. */
async function fileHandle(path, { create = false } = {}) {
  const parts = path.split("/").filter(Boolean);
  let dir = state.folder.handle;
  try {
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create });
    return await dir.getFileHandle(parts[parts.length - 1], { create });
  } catch (e) {
    return null;
  }
}

/** The picture a path names: as it is, or in images/. [path, File] or null. */
async function findPicture(path) {
  const clean = String(path).replace(/\\/g, "/").replace(/^\/+/, "");
  for (const p of [clean, `images/${clean}`]) {
    const h = await fileHandle(p);
    if (h) return [p, await h.getFile()];
  }
  return null;
}

/** Every picture in images/ (and the folders in it): [path...]. */
async function listPictures() {
  const out = [];
  const walk = async (dir, prefix) => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === "directory") await walk(h, `${prefix}${name}/`);
      else if (IMAGE_EXTS.some((e) => name.toLowerCase().endsWith(e))) out.push(`${prefix}${name}`);
    }
  };
  try {
    await walk(await state.folder.handle.getDirectoryHandle("images"), "images/");
  } catch (e) {
    // (no images folder)
  }
  return out.sort((a, b) => a.localeCompare(b));
}

async function loadPalette() {
  try {
    const h = await fileHandle("palettes/default.json");
    if (!h) return;
    const p = JSON.parse(await (await h.getFile()).text());
    const colours = (p.colours || []).map((c) => c.colour).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
    if (colours.length) state.palette = colours;
  } catch (e) {
    // (the fallback, then)
  }
}

/** Read the palettes folder's palettes. */
async function loadPalettes() {
  const out = [];
  try {
    const dir = await state.folder.handle.getDirectoryHandle(filaments.FOLDER);
    for await (const [name, h] of dir.entries()) {
      if (h.kind !== "file" || !name.toLowerCase().endsWith(".json")) continue;
      try {
        out.push(filaments.parsePalette(await (await h.getFile()).text(), name.slice(0, -5)));
      } catch (e) {
        // (not a palette)
      }
    }
  } catch (e) {
    // (no palettes folder yet)
  }
  state.palettes = out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** The posters in the posters folder: [name...]. */
async function listPosters() {
  const out = [];
  try {
    const dir = await state.folder.handle.getDirectoryHandle(poster.FOLDER);
    for await (const [name, h] of dir.entries()) {
      if (h.kind !== "file" || !name.toLowerCase().endsWith(".json")) continue;
      try {
        out.push(poster.parse(await (await h.getFile()).text()).name || name.slice(0, -5));
      } catch (e) {
        // (not a poster)
      }
    }
  } catch (e) {
    // (no posters folder yet)
  }
  return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

/** The poster named `name`'s settings, or null. */
async function readPoster(name) {
  try {
    const h = await fileHandle(poster.posterFile(name));
    return h ? poster.parse(await (await h.getFile()).text()) : null;
  } catch (e) {
    return null;
  }
}

// -- filaments --

const LAST_FILAMENTS = "thingmaker-poster-filaments";
const sameColours = (a, b) => Boolean(a && b) && a.colours.length === b.colours.length &&
  a.colours.every((f, i) => f.colour.toLowerCase() === b.colours[i].colour.toLowerCase());

/** The design's palette as the editor gives it ({name, colours: ["#c03030"...],
slots: how many filaments its printer has}, or null), as filaments. */
function designFilaments(design) {
  const colours = design ? design.colours.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toLowerCase()) : [];
  if (!colours.length) return null;
  const name = design.name || "The design's";
  const slots = design.slots || colours.length;
  const made = { name, colours: colours.map((colour) => ({ colour, type: "", name: "" })) };
  const kept = state.palettes.find((p) => p.name === name);
  // (Its filaments' names, if it's as it is in the palettes folder. Those its printer has no slots for aren't used.)
  return { name, colours: (sameColours(kept, made) ? kept : made).colours.map((f, i) => (i < slots ? { ...f } : { ...f, off: true })) };
}

/** The filaments a new poster starts with: the design's, or the last chosen here, or none. */
function startingFilaments() {
  if (state.design()) return state.design();
  let last = null;
  try {
    last = localStorage.getItem(LAST_FILAMENTS);
  } catch (e) {
    // (not kept, then)
  }
  return state.palettes.find((p) => p.name === last) || null;
}

/** Print the poster in other filaments ({name, colours}), or (null) in colours of its own. */
function useFilaments(palette) {
  remember();
  poster.setFilaments(state.recipe, palette);
  try {
    localStorage.setItem(LAST_FILAMENTS, palette ? palette.name : "");
  } catch (e) {
    // (not kept, then)
  }
  status(palette ? `Each colour is now printed in the nearest of ${palette.name}'s filaments` : "Each colour is now the picture's own");
  changed(true);
}

/** Read the filaments a Bambu Studio project is set up with, keep them as a palette, and use them. */
function filamentsFrom3mf() {
  const input = el("input", { type: "file", accept: ".3mf" });
  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const colours = filaments.projectFilaments(new Uint8Array(await file.arrayBuffer()));
      const asked = await dialogs.prompt(`Keep ${file.name}'s ${colours.length} filaments as a palette`, "Palette name", file.name.replace(/\.3mf$/i, ""));
      if (!asked || !asked.trim()) return;
      const name = filaments.safeName(asked);
      if (name.toLowerCase() === "default") throw new Error("Default is the default palette's name: choose another");
      const old = state.palettes.filter((p) => p.name.toLowerCase() === name.toLowerCase());
      if (old.length && !(await dialogs.confirm("Replace it?", `There's a palette called ${old[0].name} already. Replace its filaments with these?`,
        "Replace", "Cancel"))) return;
      const h = await fileHandle(`${filaments.FOLDER}/${filaments.fileName(name, colours.length)}`, { create: true });
      if (!h) throw new Error("Can't write in the palettes folder");
      const w = await h.createWritable();
      await w.write(filaments.paletteText(name, colours));
      await w.close();
      // (One of the same name with another number of filaments has another file: this one's instead of it.)
      const dir = await state.folder.handle.getDirectoryHandle(filaments.FOLDER);
      for (const p of old) {
        const was = filaments.fileName(p.name, p.colours.length);
        if (was.toLowerCase() !== filaments.fileName(name, colours.length).toLowerCase()) await dir.removeEntry(was).catch(() => {});
      }
      await loadPalettes();
      useFilaments({ name, colours });
    } catch (e) {
      await dialogs.message("Can't use its filaments", e.message);
    }
  });
  input.click();
}

/** A filament in words: "Filament 3 (Bambu PLA Basic)". */
function filamentName(slot) {
  const f = state.recipe.filaments.colours[slot - 1];
  const name = f.name.replace(/\s*@.*$/, ""); // (Bambu Studio's names say the printer: "Bambu PLA Basic @BBL P1S")
  return `Filament ${slot}${name ? ` (${name})` : ""}`;
}

/** How good a match a filament is, in words. */
const CLOSE = 8, FAIR = 20; // (CIEDE2000)
const matchName = (difference) => (difference < CLOSE ? "close match" : difference < FAIR ? "fair match" : "poor match");

// -- opening and saving --

function showNames() {
  $("#pm-file-name").textContent = `${state.picture || "no picture"}  \u2014  poster: ${state.name || "new (not saved yet)"}`;
}

/** Work on the picture at `path` (with the poster as it is). */
async function openPicture(path) {
  const found = await findPicture(path);
  if (!found) {
    status(`There's no picture ${path} in the folder`, true);
    return false;
  }
  try {
    let bitmap = await createImageBitmap(found[1]);
    if (bitmap.width > MAX_WIDTH) {
      const full = bitmap;
      bitmap = await createImageBitmap(full, { resizeWidth: MAX_WIDTH, resizeQuality: "high" });
      full.close();
    }
    if (state.bitmap) state.bitmap.close();
    state.bitmap = bitmap;
  } catch (e) {
    status(`Can't read ${found[0]}: ${e.message}`, true);
    return false;
  }
  state.picture = found[0];
  state.image = null;
  $("#pm-empty").hidden = true;
  $("#pm-save").disabled = false;
  $("#pm-save-as").disabled = false;
  showNames();
  update();
  return true;
}

/** Work on the poster named `name` (on the picture as it is). */
async function openPoster(name) {
  const r = await readPoster(name);
  if (!r) {
    status(`There's no poster ${name} in the posters folder`, true);
    return false;
  }
  state.recipe = r;
  state.name = r.name || name;
  state.selected = r.colours.length ? 0 : -1;
  state.dirty = false;
  forgetHistory();
  showNames();
  update();
  return true;
}

async function choosePicture() {
  const list = await listPictures();
  if (!list.length) {
    await dialogs.message("No pictures", "There are no pictures in the images folder.");
    return;
  }
  const chosen = await dialogs.chooseFrom("Open picture", "Picture", list.map((p) => [p, p.replace(/^images\//, "")]));
  if (chosen && (await openPicture(chosen))) {
    status(state.recipe.colours.length ? `The poster on ${chosen}` : `Opened ${chosen}: click on it to pick its colours`);
  }
}

async function choosePoster() {
  if (!(await keepChanges())) return;
  const NEW = "\u0000new";
  const names = await listPosters();
  const chosen = await dialogs.chooseFrom("Open poster", "Poster", [[NEW, "A new poster"], ...names.map((n) => [n, n])]);
  if (!chosen) return;
  if (chosen === NEW) {
    state.recipe = poster.recipe({ picture: state.picture || "", filaments: startingFilaments() });
    state.name = null;
    state.selected = -1;
    state.dirty = false;
    forgetHistory();
    showNames();
    update();
    status("A new poster: click on the picture to pick its colours");
  } else if (await openPoster(chosen)) {
    status(`Opened the poster ${chosen}`);
    // (On its own picture, if there's none open.)
    if (!state.bitmap && state.recipe.picture) await openPicture(state.recipe.picture);
  }
}

/** Save the poster: as it's named, or (`asNew`, or not yet named) under a
name asked for. Whether it was saved. */
async function save({ asNew = false } = {}) {
  if (!state.recipe.colours.length) {
    await dialogs.message("No colours yet", "Click on the picture to pick the poster's colours first.");
    return false;
  }
  let name = state.name;
  if (asNew || !name) {
    const suggested = state.name || (state.picture || "poster").replace(/^.*\//, "").replace(/\.[^.]*$/, "");
    const asked = await dialogs.prompt(asNew ? "Save poster as" : "Save poster", "Name", suggested);
    if (!asked) return false;
    try {
      name = poster.safeName(asked);
    } catch (e) {
      await dialogs.message("Can't save it", e.message);
      return false;
    }
    if (name !== state.name && (await fileHandle(poster.posterFile(name))) &&
      !(await dialogs.confirm("Replace it?", `There's a poster called ${name} already. Replace it with this one?`, "Replace", "Cancel"))) {
      return false;
    }
  }
  state.recipe.name = name;
  if (state.picture) state.recipe.picture = state.picture;
  const h = await fileHandle(poster.posterFile(name), { create: true });
  if (!h) {
    status(`Can't write ${poster.posterFile(name)}`, true);
    return false;
  }
  const w = await h.createWritable();
  await w.write(JSON.stringify(state.recipe, null, 1) + "\n");
  await w.close();
  state.name = name;
  state.dirty = false;
  showNames();
  status(`Saved the poster ${name} (${state.recipe.colours.length} colours)`);
  await tellEditor();
  return true;
}

/** Whether to go on and lose unsaved changes. */
async function keepChanges() {
  return !state.dirty || dialogs.confirm("Unsaved poster", "This poster has changes that haven't been saved. Go on without them?",
    "Go on", "Cancel");
}

/** Tell the editor the poster's saved (it uses it where it was asked for):
with the filaments it's printed in, and the colours of those it uses. */
async function tellEditor() {
  const f = state.recipe.filaments;
  compute();
  const used = f && state.result ? [...new Set(state.result.filaments.filter((m, i) => m && state.result.counts[i]).map((m) => poster.hex(m.rgb)))] : [];
  if (state.onSaved) await state.onSaved(state.name, f && { name: f.name, colours: f.colours.map((c) => c.colour), used });
}

/** Back to the editor: saving the poster first if it's changed (or leaving it). */
async function back() {
  if (state.dirty && state.recipe.colours.length) {
    const choice = await dialogs.modal("Save the poster?", () => ({
      body: el("div", { class: "note" }, `Save the poster ${state.name || ""} before going back to the design?`),
      buttons: [["Cancel", null], ["Don't save", "leave"], ["Save", "save", "primary"]],
    }));
    if (!choice) return;
    if (choice === "save" && !(await save())) return;
  }
  state.close();
}

// -- working it out --

let pending = 0;
/** Work the poster out again (soon), and show it. */
function update({ now = false } = {}) {
  clearTimeout(pending);
  if (now) compute();
  else pending = setTimeout(compute, 120);
  renderSide();
}

function compute() {
  if (!state.bitmap) return;
  const r = state.recipe;
  const width = Math.min(r.width, state.bitmap.width);
  const height = Math.max(1, Math.round((state.bitmap.height * width) / state.bitmap.width));
  if (!state.image || state.image.width !== width) {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(state.bitmap, 0, 0, width, height);
    const rgba = ctx.getImageData(0, 0, width, height);
    state.image = poster.rgbOf({ width, height, channels: 4, data: rgba.data });
    state.soft = null;
    for (const c of [pictureCanvas, posterCanvas]) {
      c.width = width;
      c.height = height;
    }
  }
  state.result = poster.posterise(state.image, r);
  draw();
  renderSide();
}

function draw() {
  const p = state.result;
  if (!p) return;
  const view = $("#pm-view").value;
  const highlight = $("#pm-highlight").checked && state.selected >= 0 ? state.selected : null;
  pictureCanvas.hidden = view === "poster";
  posterCanvas.hidden = view === "picture";
  const put = (canvas, data) => canvas.getContext("2d").putImageData(new ImageData(data, p.width, p.height), 0, 0);
  // (The picture as it is; the poster greys out all but the selected colour, if asked.)
  put(posterCanvas, poster.render(p, { highlight }));
  put(pictureCanvas, poster.render(p, { source: state.image }));
}

/** The picture's softened pixels (for sampling from). */
function softened() {
  if (!state.soft || state.soft.sigma !== state.recipe.soften) {
    state.soft = { sigma: state.recipe.soften, image: poster.soften(state.image, state.recipe.soften) };
  }
  return state.soft.image;
}

/** Where a click on `canvas` is in the picture: [x, y] from 0 to 1, or null. */
function pointAt(canvas, e) {
  const box = canvas.getBoundingClientRect();
  const scale = Math.min(box.width / canvas.width, box.height / canvas.height);
  const [w, h] = [canvas.width * scale, canvas.height * scale];
  const x = (e.clientX - box.left - (box.width - w) / 2) / w;
  const y = (e.clientY - box.top - (box.height - h) / 2) / h;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? [x, y] : null;
}

function clicked(e) {
  if (!state.image) return;
  const at = pointAt(e.currentTarget, e);
  if (!at) return;
  const img = softened();
  const rgb = poster.sample(img, Math.min(img.width - 1, Math.floor(at[0] * img.width)), Math.min(img.height - 1, Math.floor(at[1] * img.height)));
  const s = { x: at[0], y: at[1], rgb };
  const colours = state.recipe.colours;
  if (state.picking >= 0 && colours[state.picking]) {
    // (Resample: this is the colour's only sample now.)
    remember();
    const c = colours[state.picking];
    c.samples = [s];
    stopPicking();
    status(`${c.name} is now sampled from ${poster.hex(rgb)}`);
  } else if (e.shiftKey && state.selected >= 0) {
    remember();
    colours[state.selected].samples.push(s);
    status(`Added ${poster.hex(rgb)} to ${colours[state.selected].name}`);
  } else {
    if (colours.length >= poster.MAX_COLOURS) {
      status(`A poster can have at most ${poster.MAX_COLOURS} colours`, true);
      return;
    }
    remember();
    let n = colours.length + 1;
    while (colours.some((c) => c.name === `Colour ${n}`)) n++;
    colours.push({ name: `Colour ${n}`, range: poster.DEFAULT_RANGE, samples: [s], output: null, filament: null });
    state.selected = colours.length - 1;
    status(`New colour from ${poster.hex(rgb)} - Shift+click to add more of the picture to it`);
  }
  state.dirty = true;
  update({ now: true });
  const m = state.result.filaments[state.selected];
  if (m) status(`${$("#pm-status").textContent}. Printed in ${filamentName(m.slot)}: ${matchName(m.difference)}`);
}

// -- undo --

const HISTORY = 200;

function snapshot() {
  return JSON.stringify({ recipe: state.recipe, selected: state.selected });
}

/** Keep the poster as it is, to come back to with Undo: called before each change to it. */
function remember() {
  state.undo.push(snapshot());
  if (state.undo.length > HISTORY) state.undo.shift();
  state.redo = [];
  showHistory();
}

/** Start the history afresh (a poster opened, or a new one). */
function forgetHistory() {
  state.undo = [];
  state.redo = [];
  stopPicking();
  showHistory();
}

function showHistory() {
  $("#pm-undo").disabled = !state.undo.length;
  $("#pm-redo").disabled = !state.redo.length;
}

/** Undo (or, `back` false, redo) the last change. */
function undo(back = true) {
  const [from, to] = back ? [state.undo, state.redo] : [state.redo, state.undo];
  if (!from.length) return;
  to.push(snapshot());
  const was = JSON.parse(from.pop());
  state.recipe = poster.recipe(was.recipe);
  state.selected = Math.min(was.selected, state.recipe.colours.length - 1);
  stopPicking();
  showHistory();
  status(back ? "Undone" : "Redone");
  changed(true);
}

// -- resampling --

/** Take colour i's sample again from the next click on the picture (or, picking it already, stop). */
function resample(i) {
  if (state.picking === i) {
    stopPicking();
    status("Resampling stopped");
    renderSide();
    return;
  }
  state.picking = i;
  state.selected = i;
  document.body.classList.add("picking");
  status(`Click the picture for ${state.recipe.colours[i].name}'s colour (Esc to stop)`);
  renderSide();
  draw();
}

function stopPicking() {
  state.picking = -1;
  document.body.classList.remove("picking");
}

// -- the side panel --

function changed(now = false) {
  state.dirty = true;
  update({ now });
}

/** Print colour i as another (poster.replaceColour()'s `to`), or (null) as its own again. */
function replaceColour(i, to) {
  const c = state.recipe.colours[i];
  const was = [c.output, c.filament].join();
  const before = snapshot();
  poster.replaceColour(state.recipe, i, to);
  if ([c.output, c.filament].join() === was) return;
  state.undo.push(before);
  state.redo = [];
  showHistory();
  state.selected = i;
  changed(true);
  const m = state.result.filaments[i];
  const as = `${m ? filamentName(m.slot) : poster.hex(state.result.colours[i])}`;
  status(!to ? `${c.name} is automatic again: ${m ? as : "the picture's own colour"}`
    : to.colour && m && m.difference >= 1 ? `${c.name} is replaced by ${to.colour}, printed in ${as}: ${matchName(m.difference)}`
      : `${c.name} is replaced by ${as}`);
}

/** Every colour as its own again. */
function replaceNone() {
  remember();
  state.recipe.colours.forEach((c, i) => poster.replaceColour(state.recipe, i, null));
  status("Every colour is automatic again");
  changed(true);
}

/** Choose what colour i's printed as: one of the filaments loaded (if the
poster has some - if not, one of the palette's), another of the poster's
colours, any colour at all, or its own. */
async function chooseOutput(i) {
  if (!state.result) return;
  const p = state.result;
  const c = state.recipe.colours[i];
  const own = p.picture[i];
  const all = state.recipe.filaments;
  const nearest = all ? poster.filamentFor(all, own).slot : null;
  const picker = el("input", { type: "color", value: poster.hex(p.own[i]) });
  const swatches = (colours, close) => el("div", { class: "swatches" }, colours.map(([h, title]) => el("button", { type: "button",
    style: `background:${h}`, title, onclick: () => close({ colour: h }) })));
  const others = state.recipe.colours.map((o, j) => [poster.hex(p.picture[j]), `${o.name}, ${poster.hex(p.picture[j])}`]).filter((o, j) => j !== i);
  const chosen = await dialogs.modal(`Print ${c.name} as`, (close) => ({
    body: el("div", {},
      el("div", { class: "note own-colour" }, "The colour in the picture:", el("span", { class: "chip", style: `background:${poster.hex(own)}` })),
      all ? el("div", { class: "filament-list" }, all.colours.map((f, k) => {
        const m = poster.filamentFor({ colours: [{ colour: f.colour }] }, own);
        return el("button", { type: "button", class: p.filaments[i].slot === k + 1 ? "now" : null, disabled: Boolean(f.off), onclick: () => close({ slot: k + 1 }) },
          el("span", { class: "chip", style: `background:${f.colour}` }), el("span", {}, filamentName(k + 1)),
          el("span", { class: "note" }, f.off ? "not in use" : `${k + 1 === nearest ? "nearest, " : ""}${matchName(m.difference)}`));
      })) : el("div", {}, el("div", { class: "note" }, "The design's filaments (the default palette):"), swatches(state.palette.map((h) => [h, h]), close)),
      others.length ? el("div", { class: "note" }, "Another of the picture's colours:") : null,
      others.length ? swatches(others, close) : null,
      el("div", { class: "note" }, all ? "Or any colour (it's printed in the filament nearest it):" : "Or any colour:"), picker),
    buttons: [["Cancel", null], [all ? "Automatic (the nearest)" : "The picture's own", { own: true }], ["Use this colour", () => ({ colour: picker.value }), "primary"]],
  }));
  if (chosen) replaceColour(i, chosen.own ? null : chosen);
}

/** A row of swatches to print colour i as, in one click: the filaments in
use (or the palette's colours), its own, or (...) any other. */
function printAs(c, i) {
  const all = state.recipe.filaments;
  const p = state.result;
  const replaced = poster.isReplaced(c);
  const choices = all ? all.colours.map((f, k) => ({ colour: f.colour, to: { slot: k + 1 }, title: filamentName(k + 1), off: f.off }))
    : state.palette.map((h) => ({ colour: h.toLowerCase(), to: { colour: h }, title: h }));
  const shown = all ? p && p.filaments[i] && p.filaments[i].slot : c.output;
  return el("div", { class: "print-as" }, "Print as:",
    el("button", { type: "button", class: "auto", "aria-pressed": String(!replaced), onclick: () => replaceColour(i, null),
      title: all ? "The filament nearest the colour in the picture" : "The picture's own colour" }, "Auto"),
    choices.filter((o) => !o.off).map((o) => el("button", { type: "button", class: "swatch", style: `background:${o.colour}`, title: `Replace ${c.name} with ${o.title}`,
      "aria-label": o.title, "aria-pressed": String(replaced && shown === (all ? o.to.slot : o.colour)), onclick: () => replaceColour(i, o.to) })),
    el("button", { type: "button", title: "Another of the picture's colours, or any colour at all", onclick: () => chooseOutput(i) }, "Other..."));
}

function colourRow(c, i) {
  const colours = state.recipe.colours;
  const p = state.result;
  const shown = p && p.colours[i] ? poster.hex(p.colours[i]) : "#888888";
  const share = p && p.counts[i] !== undefined ? `${((100 * p.counts[i]) / (p.width * p.height)).toFixed(1)}%` : "";
  // The filament it's printed in, and any other colours that come out the same.
  const m = p && p.filaments[i] && state.recipe.filaments ? p.filaments[i] : null;
  const alike = m ? colours.filter((o, j) => j !== i && p.filaments[j] && p.filaments[j].slot === m.slot).map((o) => o.name) : [];
  const number = el("input", { type: "number", min: 0, max: 100, step: 1, value: c.range });
  const slider = el("input", { type: "range", min: 0, max: 60, step: 1, value: Math.min(60, c.range) });
  const setRange = (v) => {
    const range = Math.max(0, Math.min(100, Number(v) || 0));
    if (range !== c.range) remember();
    c.range = range;
    number.value = c.range;
    slider.value = Math.min(60, c.range);
    changed();
  };
  number.addEventListener("change", () => setRange(number.value));
  // (While it's dragged, only the number follows it: the poster's worked out again when it's let go.)
  slider.addEventListener("input", () => {
    number.value = slider.value;
  });
  slider.addEventListener("change", () => setRange(slider.value));
  const name = el("input", { type: "text", class: "name", value: c.name });
  name.addEventListener("change", () => {
    remember();
    c.name = name.value;
    state.dirty = true;
  });
  const move = (by) => {
    const j = i + by;
    if (j < 0 || j >= colours.length) return;
    remember();
    [colours[i], colours[j]] = [colours[j], colours[i]];
    if (state.recipe.rest === i) state.recipe.rest = j;
    else if (state.recipe.rest === j) state.recipe.rest = i;
    state.selected = j;
    changed(true);
  };
  const remove = () => {
    remember();
    stopPicking();
    colours.splice(i, 1);
    const rest = state.recipe.rest;
    if (rest === i) state.recipe.rest = "nearest";
    else if (typeof rest === "number" && rest > i) state.recipe.rest = rest - 1;
    state.selected = Math.min(state.selected, colours.length - 1);
    changed(true);
  };
  const row = el("div", { class: `colour-row${i === state.selected ? " selected" : ""}` },
    el("button", { type: "button", class: "out", style: `background:${shown}`, title: m ? `Printed in ${filamentName(m.slot)}, ${shown}: click to print it as another`
      : c.output ? `Replaced by ${c.output}: click to change`
      : `The picture's own colour here (${shown}): click to print it as another`, onclick: () => chooseOutput(i) }),
    name,
    el("span", { class: "tools" },
      el("span", { class: "note", title: "How much of the poster is this colour" }, share),
      el("button", { type: "button", class: `resample${state.picking === i ? " active" : ""}`,
        title: state.picking === i ? "Click the picture for this colour's sample (click here or Esc to stop)"
          : "Resample: click the picture to take this colour's sample again from there (Shift+click adds one instead)",
        onclick: () => resample(i) }, "Resample"),
      el("button", { type: "button", title: "Move up (a pixel in range of two colours goes to the nearer)", onclick: () => move(-1), disabled: i === 0 }, "↑"),
      el("button", { type: "button", title: "Move down", onclick: () => move(1), disabled: i === colours.length - 1 }, "↓"),
      el("button", { type: "button", title: "Delete this colour", onclick: remove }, "✕")),
    m || (p && p.picture[i] && c.output) ? el("div", { class: "match" },
      el("span", { class: "chip", style: `background:${poster.hex(p.picture[i])}`, title: `The colour in the picture: ${poster.hex(p.picture[i])}` }), "\u2192",
      // (Replaced by a colour that's no filament's: that, then the filament nearest it.)
      m && c.output && m.difference >= 1 ? [el("span", { class: "chip", style: `background:${c.output}`, title: `Replaced by ${c.output}` }), "\u2192"] : null,
      el("span", { class: "chip", style: `background:${shown}` }), m ? filamentName(m.slot) : shown,
      // (How like it is says nothing of one that's been replaced by that very filament.)
      m && !m.chosen && !(c.output && m.difference < 1)
        ? el("span", { class: m.difference < FAIR ? "quality" : "quality poor", title: `How different they look: ${m.difference.toFixed(0)} (1 is just noticeable)` }, matchName(m.difference)) : null,
      poster.isReplaced(c) ? el("span", { class: "quality" }, "replaced") : null,
      alike.length ? el("span", { class: "alike" }, `The same filament as ${alike.join(", ")}`) : null) : null,
    printAs(c, i),
    el("label", { class: "range", title: "How different from the samples a pixel can be and still be this colour (0: exactly the same; 20: about as different as two shades of one colour)" },
      "Range", slider, number),
    el("div", { class: "samples" }, "Samples:", c.samples.map((s, k) => el("button", { type: "button", class: "sample", style: `background:${poster.hex(s.rgb)}`,
      title: `${poster.hex(s.rgb)} - click to remove this sample`, onclick: (e) => {
        e.stopPropagation();
        remember();
        c.samples.splice(k, 1);
        changed(true);
      } })), c.samples.length ? null : " none - Shift+click the picture to add some"));
  row.addEventListener("click", (e) => {
    if (e.target.closest("input, button")) return;
    state.selected = i;
    renderSide();
    draw();
  });
  return row;
}

/** The filaments the poster's printed in: a palette's, and which of them to use. */
function filamentSection() {
  const f = state.recipe.filaments;
  const OWN = "\u0000own", AS_IS = "\u0000as-is";
  const kept = f ? state.palettes.find((p) => p.name === f.name) : null;
  const pick = el("select", {}, el("option", { value: OWN }, "None: the picture's own colours"),
    f && !kept ? el("option", { value: AS_IS, selected: true }, f.name || "Its own") : null,
    state.palettes.map((p) => el("option", { value: p.name, selected: Boolean(f) && p.name === f.name }, `${p.name} (${p.colours.length})`)));
  pick.addEventListener("change", () => {
    if (pick.value !== AS_IS) useFilaments(pick.value === OWN ? null : state.palettes.find((p) => p.name === pick.value));
  });
  const on = f ? f.colours.filter((c) => !c.off).length : 0;
  const used = new Set(f && state.result ? state.result.filaments.filter((m, i) => m && state.result.counts[i]).map((m) => m.slot) : []);
  const toggle = (c, i) => {
    if (!c.off && on === 1) {
      status("It needs at least one filament", true);
      return;
    }
    remember();
    if (c.off) delete c.off;
    else c.off = true;
    status(`${filamentName(i + 1)} is ${c.off ? "left out" : "in use"}`);
    changed(true);
  };
  return [
    el("h3", {}, "Printer's filaments"),
    el("div", { class: "filament-pick" }, pick,
      el("button", { type: "button", title: "Read the filaments from a Bambu Studio project (.3mf), and keep them in the palettes folder. " +
        "In Bambu Studio, sync the filaments with the printer, then save the project", onclick: filamentsFrom3mf }, "From a 3MF...")),
    f ? el("div", { class: "slots" }, f.colours.map((c, i) => el("button", { type: "button", class: `slot${c.off ? " off" : ""}`, "aria-pressed": String(!c.off),
      title: `${filamentName(i + 1)}, ${c.colour}: ${c.off ? "left out - click to use it" : `${used.has(i + 1) ? "used by this poster" : "not needed by this poster"} - click to leave it out`}`,
      onclick: () => toggle(c, i) }, el("span", { class: "chip", style: `background:${c.colour}` }), String(i + 1)))) : null,
    el("div", { class: "note" }, f ? `The poster is shown in these filaments: each colour in the one nearest it. It uses ${used.size} of them. Click one to leave it out.`
      : "Choose what's loaded in the printer to see the poster in those colours."),
    f && kept && !sameColours(kept, f) ? el("div", { class: "note" }, `The palette ${kept.name} has changed since. `,
      el("button", { type: "button", onclick: () => useFilaments(kept) }, "Use it as it is now")) : null,
    state.design() && !sameColours(state.design(), f)
      ? el("div", { class: "note" }, `The design is printed in ${state.design().name}. `,
      el("button", { type: "button", onclick: () => useFilaments(state.design()) }, "Use the design's")) : null,
  ];
}

function setting(label, input, tip) {
  return [el("label", { title: tip }, label), input];
}

function renderSide() {
  const side = $("#pm-side");
  const r = state.recipe;
  if (!state.bitmap) {
    side.replaceChildren(el("div", { class: "note" }, "Open a picture from the images folder to start."));
    return;
  }
  const num = (key, lo, hi, step, tip, label) => {
    const input = el("input", { type: "number", min: lo, max: hi, step, value: r[key] });
    input.addEventListener("change", () => {
      remember();
      r[key] = Math.max(lo, Math.min(hi, Number(input.value) || 0));
      changed();
    });
    return setting(label, input, tip);
  };
  const width = el("select", {}, [...new Set([...WIDTHS, r.width])].sort((a, b) => a - b).map((w) => el("option", { value: w, selected: w === r.width }, `${w} pixels`)));
  width.addEventListener("change", () => {
    remember();
    r.width = Number(width.value);
    changed();
  });
  const rest = el("select", {}, el("option", { value: "nearest" }, "Its nearest colour"),
    r.colours.map((c, i) => el("option", { value: i, selected: r.rest === i }, c.name)));
  rest.addEventListener("change", () => {
    remember();
    r.rest = rest.value === "nearest" ? "nearest" : Number(rest.value);
    changed();
  });
  const p = state.result;
  const unmatched = p && r.colours.length ? `${((100 * p.unmatched) / (p.width * p.height)).toFixed(1)}% of the picture is in no colour's range.` : "";
  side.replaceChildren(
    el("div", { class: "note" }, "Click the picture to start a colour from what's there: everything in its range, all over the picture, " +
      "becomes that colour. Shift+click to add another sample to the selected colour (two shades of green, say); " +
      "Resample to take a colour's sample again, from the next click. Print as replaces a colour with any other, " +
      "as a solarised picture does. Ctrl+Z undoes a change."),
    ...filamentSection().filter(Boolean),
    el("h3", {}, `Colours (${r.colours.length})`),
    r.colours.some(poster.isReplaced) ? el("div", { class: "note" }, "Some colours are replaced by others. ",
      el("button", { type: "button", onclick: replaceNone }, "All automatic")) : "",
    el("div", { class: "colours" }, r.colours.map(colourRow)),
    el("h3", {}, "Everything else"),
    el("div", { class: "settings" },
      ...setting("Goes to", rest, "Where a pixel in no colour's range goes"),
    ),
    el("div", { class: "note" }, unmatched),
    el("h3", {}, "Cleaning up"),
    el("div", { class: "settings" },
      ...setting("Detail", width, "How many pixels across the poster is: more keeps finer detail (thingmaker prints about 4 a millimetre)"),
      ...num("soften", 0, 5, 0.5, "Blur the picture this much (pixels) before matching colours, so speckled areas come out as one", "Soften"),
      ...num("smooth", 0, 8, 1, "Smooth the colours' edges this many times", "Smooth edges"),
      ...num("speck", 0, 2000, 5, "Merge patches smaller than this (pixels) into what's round them - too small to print", "Smallest patch")));
}

// -- opening and closing the workspace --

const PAGE = `<header id="pm-toolbar">
  <b class="title">Poster maker</b>
  <button type="button" id="pm-open" title="Work on another picture from the images folder (the poster stays as it is - try it on several)">Open picture...</button>
  <button type="button" id="pm-open-poster" title="Change a poster from the posters folder, or start a new one">Open poster...</button>
  <button type="button" id="pm-save" class="primary" disabled title="Save the poster in the posters folder (Ctrl+S): every picture coloured by it changes">Save poster</button>
  <button type="button" id="pm-save-as" disabled title="Save the poster under another name, leaving the one it was">Save as...</button>
  <span class="sep"></span>
  <button type="button" id="pm-undo" disabled title="Undo the last change to the poster (Ctrl+Z)">Undo</button>
  <button type="button" id="pm-redo" disabled title="Redo what was undone (Ctrl+Y)">Redo</button>
  <span class="sep"></span>
  <label>View <select id="pm-view">
    <option value="both">Picture and poster</option>
    <option value="picture">Picture</option>
    <option value="poster">Poster</option>
  </select></label>
  <label title="Grey out all but the selected colour in the poster"><input type="checkbox" id="pm-highlight"> Show the selected colour</label>
  <span id="pm-file-name"></span>
  <span class="spacer"></span>
  <button type="button" id="pm-back" class="primary" title="Back to the design (saving the poster first, if you like)">Done</button>
</header>
<main id="pm-main">
  <div id="pm-views">
    <div class="empty" id="pm-empty">Open a picture to make a poster of it: a few flat colours, ready to print.</div>
    <canvas id="pm-picture-canvas" hidden></canvas>
    <canvas id="pm-poster-canvas" hidden></canvas>
  </div>
  <aside id="pm-side"></aside>
</main>
<footer id="pm-statusbar"><span id="pm-status">Ready</span></footer>`;

function onKey(e) {
  const key = e.key.toLowerCase();
  // (Not while a dialog's open: it has its own keys.)
  if (document.querySelector("#modal-root > *")) return;
  if ((e.ctrlKey || e.metaKey) && key === "s") {
    e.preventDefault();
    save();
  }
  // (In a text box, its own undo.)
  const typing = e.target.closest && e.target.closest("input[type=text], input[type=number], textarea");
  if ((e.ctrlKey || e.metaKey) && !typing) {
    if (key === "z" && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (key === "y" || (key === "z" && e.shiftKey)) {
      e.preventDefault();
      undo(false);
    }
  }
  if (key === "escape" && state.picking >= 0) {
    stopPicking();
    status("Resampling stopped");
    renderSide();
  }
}

function onUnload(e) {
  if (state.dirty) e.preventDefault();
}

/** Whether the poster maker's open. */
export const isOpen = () => Boolean(root);

/** Open the poster maker over the page, in the thingmaker folder `folder()`
gives ({handle, name}), with the editor's `dialogs`: on the picture at `image` and the
poster named `name` (a new one if there's none), told the design's
palette by `design()` (designFilaments()), and calling `onSaved(name,
filaments)` each time the poster's saved. Resolves when it's closed again
(Done), having let go of everything it held. */
export async function open({ folder, dialogs: theirs, image = null, name = null, design = () => null, onSaved = null }) {
  if (root) return;
  dialogs = theirs;
  el = theirs.el;
  state = fresh();
  state.design = () => designFilaments(design());
  state.onSaved = onSaved;
  state.getFolder = folder;
  root = el("div", { class: "postermaker", role: "dialog", "aria-label": "Poster maker" });
  root.innerHTML = PAGE;
  document.body.append(root);
  document.body.classList.add("postermaker-open");
  pictureCanvas = $("#pm-picture-canvas");
  posterCanvas = $("#pm-poster-canvas");
  for (const c of [pictureCanvas, posterCanvas]) c.addEventListener("click", clicked);
  $("#pm-open").addEventListener("click", choosePicture);
  $("#pm-open-poster").addEventListener("click", choosePoster);
  $("#pm-save").addEventListener("click", () => save());
  $("#pm-save-as").addEventListener("click", () => save({ asNew: true }));
  $("#pm-back").addEventListener("click", back);
  $("#pm-undo").addEventListener("click", () => undo());
  $("#pm-redo").addEventListener("click", () => undo(false));
  $("#pm-view").addEventListener("change", draw);
  $("#pm-highlight").addEventListener("change", draw);
  document.addEventListener("keydown", onKey);
  window.addEventListener("beforeunload", onUnload);
  const closed = new Promise((resolve) => {
    state.close = () => {
      clearTimeout(pending);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onUnload);
      document.body.classList.remove("postermaker-open", "picking");
      // (Let go of the picture and the canvases' pixels now, not whenever they're collected.)
      if (state.bitmap) state.bitmap.close();
      for (const c of [pictureCanvas, posterCanvas]) {
        c.width = 0;
        c.height = 0;
      }
      root.remove();
      root = pictureCanvas = posterCanvas = null;
      state = fresh();
      resolve();
    };
  });
  showHistory();
  renderSide();
  try {
    state.folder = await state.getFolder();
    await loadPalette();
    await loadPalettes();
    if (name) await openPoster(name);
    else state.recipe = poster.recipe({ picture: image || "", filaments: startingFilaments() });
    const picture = image || state.recipe.picture;
    if (picture) await openPicture(picture);
    showNames();
    if (state.bitmap) {
      status(state.name ? `The poster ${state.name} on ${state.picture}` : `Click on ${state.picture} to pick the poster's colours`);
    }
  } catch (e) {
    console.error(e);
    status(`Can't start: ${e.message}`, true);
  }
  return closed;
}
