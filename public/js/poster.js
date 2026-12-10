// The poster maker (postermaker.html, the web version's /postermaker/): a
// poster's settings (lib/poster.js) - the few flat colours a picture's
// printed in, picked out by clicking on it - made or changed on a picture
// from the thingmaker folder, and kept in its posters folder as NAME.json,
// for any picture decoration to be coloured by.
import * as poster from "/lib/poster.js";
import { connect } from "../../static/folder.js";
import * as dialogs from "./dialogs.js";
import { el } from "./dialogs.js";

const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp"];
const WIDTHS = [400, 600, 800, 1200, 1600];
const FALLBACK_PALETTE = ["#f0f0f0", "#202020", "#c03030", "#2050c0", "#f0c020", "#30a040", "#ff6a13", "#808080"];

const $ = (s) => document.querySelector(s);
const pictureCanvas = $("#picture-canvas");
const posterCanvas = $("#poster-canvas");

const state = {
  folder: null, // {handle, name}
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
};

function status(text, flash = false) {
  const s = $("#status");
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

// -- opening and saving --

function showNames() {
  $("#file-name").textContent = `${state.picture || "no picture"}  \u2014  poster: ${state.name || "new (not saved yet)"}`;
  const url = new URL(location.href);
  if (state.picture) url.searchParams.set("image", state.picture);
  if (state.name) url.searchParams.set("poster", state.name);
  else url.searchParams.delete("poster");
  history.replaceState(null, "", url);
}

/** Work on the picture at `path` (with the poster as it is). */
async function openPicture(path) {
  const found = await findPicture(path);
  if (!found) {
    status(`There's no picture ${path} in the folder`, true);
    return false;
  }
  try {
    state.bitmap = await createImageBitmap(found[1]);
  } catch (e) {
    status(`Can't read ${found[0]}: ${e.message}`, true);
    return false;
  }
  state.picture = found[0];
  state.image = null;
  $("#empty").hidden = true;
  $("#save").disabled = false;
  $("#save-as").disabled = false;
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
    state.recipe = poster.recipe({ picture: state.picture || "" });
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
  const told = tellEditor();
  status(`Saved the poster ${name} (${state.recipe.colours.length} colours)` +
    (told ? "" : " - choose it as a picture's Poster in thingmaker"));
  return true;
}

/** Whether to go on and lose unsaved changes. */
async function keepChanges() {
  return !state.dirty || dialogs.confirm("Unsaved poster", "This poster has changes that haven't been saved. Go on without them?",
    "Go on", "Cancel");
}

/** The thingmaker editor that opened this tab, if it's still open. */
function editor() {
  try {
    return window.opener && !window.opener.closed && window.opener.location.origin === location.origin ? window.opener : null;
  } catch (e) {
    return null; // (not thingmaker's)
  }
}

/** Tell the editor that opened this tab the poster's saved (it uses it
where it was asked for). Whether there was one to tell. */
function tellEditor() {
  const tab = editor();
  if (tab) tab.postMessage({ type: "thingmaker-poster-saved", name: state.name, picture: state.picture }, location.origin);
  return Boolean(tab);
}

/** Back to the editor: saving the poster first if it's changed (or
leaving it), then closing this tab - or, if it wasn't opened from the
editor, going to it here. */
async function back() {
  if (state.dirty && state.recipe.colours.length) {
    const choice = await dialogs.modal("Save the poster?", () => ({
      body: el("div", { class: "note" }, `Save the poster ${state.name || ""} before going back to thingmaker?`),
      buttons: [["Cancel", null], ["Don't save", "leave"], ["Save", "save", "primary"]],
    }));
    if (!choice) return;
    if (choice === "save" && !(await save())) return;
    state.dirty = false;
  }
  const home = new URL("../", location.href).href;
  const tab = editor();
  if (!tab) {
    location.href = home;
    return;
  }
  tab.focus();
  window.close();
  // (Still here a moment later: the browser wouldn't close it - go to the editor in it.)
  setTimeout(() => {
    location.href = home;
  }, 500);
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
  const view = $("#view").value;
  const highlight = $("#highlight").checked && state.selected >= 0 ? state.selected : null;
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
    colours.push({ name: `Colour ${colours.length + 1}`, range: poster.DEFAULT_RANGE, samples: [s], output: null });
    state.selected = colours.length - 1;
    status(`New colour from ${poster.hex(rgb)} - Shift+click to add more of the picture to it`);
  }
  state.dirty = true;
  update({ now: true });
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
  $("#undo").disabled = !state.undo.length;
  $("#redo").disabled = !state.redo.length;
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

/** Choose a colour's printed colour: one of the palette's, the picture's own, or any. */
async function chooseOutput(c) {
  const picker = el("input", { type: "color", value: c.output || poster.hex(state.result.colours[state.recipe.colours.indexOf(c)]) });
  const chosen = await dialogs.modal(`${c.name}'s colour`, (close) => ({
    body: el("div", {},
      el("div", { class: "note" }, "The design's filaments (the default palette):"),
      el("div", { class: "swatches" }, state.palette.map((h) => el("button", { type: "button", style: `background:${h}`, title: h,
        onclick: () => close(h) }))),
      el("div", { class: "note" }, "Or any colour:"), picker),
    buttons: [["Cancel", null], ["The picture's own", () => ""], ["Use this colour", () => picker.value, "primary"]],
  }));
  if (chosen === null || chosen === undefined) return;
  remember();
  c.output = chosen || null;
  changed(true);
}

function colourRow(c, i) {
  const colours = state.recipe.colours;
  const p = state.result;
  const shown = p && p.colours[i] ? poster.hex(p.colours[i]) : "#888888";
  const share = p && p.counts[i] !== undefined ? `${((100 * p.counts[i]) / (p.width * p.height)).toFixed(1)}%` : "";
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
    el("button", { type: "button", class: "out", style: `background:${shown}`, title: c.output ? `Printed ${c.output}: click to change`
      : `The picture's own colour here (${shown}): click to choose a filament's`, onclick: () => chooseOutput(c) }),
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

function setting(label, input, tip) {
  return [el("label", { title: tip }, label), input];
}

function renderSide() {
  const side = $("#side");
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
      "Resample to take a colour's sample again, from the next click. Ctrl+Z undoes a change."),
    el("h3", {}, `Colours (${r.colours.length})`),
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

// -- start --

async function start() {
  for (const c of [pictureCanvas, posterCanvas]) c.addEventListener("click", clicked);
  $("#open").addEventListener("click", choosePicture);
  $("#open-poster").addEventListener("click", choosePoster);
  $("#save").addEventListener("click", () => save());
  $("#save-as").addEventListener("click", () => save({ asNew: true }));
  $("#back").addEventListener("click", back);
  $("#undo").addEventListener("click", () => undo());
  $("#redo").addEventListener("click", () => undo(false));
  showHistory();
  $("#view").addEventListener("change", draw);
  $("#highlight").addEventListener("change", draw);
  document.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && key === "s") {
      e.preventDefault();
      save();
    }
    // (In a text box, its own undo.)
    const typing = e.target.closest && e.target.closest("input[type=text], input[type=number], textarea");
    if ((e.ctrlKey || e.metaKey) && !typing && !document.querySelector("#modal-root > *")) {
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
  });
  window.addEventListener("beforeunload", (e) => {
    if (state.dirty) e.preventDefault();
  });
  renderSide();
  state.folder = await connect();
  await loadPalette();
  // (?image=PATH&poster=NAME: the picture, and the poster to change - a new one if there's none.)
  const params = new URL(location.href).searchParams;
  if (params.get("poster")) await openPoster(params.get("poster"));
  else state.recipe = poster.recipe({ picture: params.get("image") || "" });
  const picture = params.get("image") || state.recipe.picture;
  if (picture) await openPicture(picture);
  showNames();
  if (state.bitmap) {
    status(state.name ? `The poster ${state.name} on ${state.picture}` : `Click on ${state.picture} to pick the poster's colours`);
  }
}

start().catch((e) => {
  console.error(e);
  status(`Can't start: ${e.message}`, true);
});
