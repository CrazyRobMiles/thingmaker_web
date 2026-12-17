// The web version's stand-in for public/js/api.js: the same calls, answered
// by Web Workers in this page (static/engine-worker.js for the design,
// static/build-worker.js for the live model and for Build) instead of a
// server. The static build puts this in place of public/js/api.js.
import { candidates, storedPath } from "../lib/files-browser.js";
import { connect } from "./folder.js";
import { fileStem } from "../lib/numbers.js";
import * as fonts from "./fonts.js";
import * as importer from "./importer.js";

const ENGINE = new URL("./engine-worker.js", import.meta.url);
const BUILDER = new URL("./build-worker.js", import.meta.url);
const LAST_DESIGN = "thingmaker.lastDesign";

// A worker whose WASM memory has grown past this (it never shrinks) is
// replaced by a fresh one once it has nothing left to answer.
const RECYCLE_BYTES = 1024 * 1024 * 1024;

let folder = null;
let starting = null;
let seq = 0;
const waiting = new Map(); // id -> {resolve, reject, role}
// The design's worker and the live model's: each {url, name, worker, ready, pending, recycle}.
const engine = { url: ENGINE, name: "engine", worker: null, ready: null, pending: 0, recycle: false };
const live = { url: BUILDER, name: "live model", worker: null, ready: null, pending: 0, recycle: false };

function worker(url, handle) {
  const w = new Worker(url, { type: "module" });
  const ready = new Promise((resolve, reject) => {
    w.addEventListener("message", function first(e) {
      if (e.data.type === "ready") resolve();
      else if (e.data.type === "failed") reject(new Error(e.data.message));
      else return;
      w.removeEventListener("message", first);
    });
    w.addEventListener("error", (e) => reject(new Error(e.message || "a worker couldn't start")));
  });
  w.postMessage({ type: "init", handle });
  return [w, ready];
}

/** Start `role`'s worker (or a fresh one in place of the one it has). */
function start(role) {
  const [w, workerReady] = worker(role.url, folder.handle);
  w.addEventListener("message", (e) => answer(role, e));
  role.worker = w;
  role.ready = workerReady;
  role.recycle = false;
  return workerReady;
}

function answer(role, e) {
  const msg = e.data;
  if (msg.type === "subassemblies-changed") {
    // (A live model worker starting now reads them afresh anyway.)
    if (live.worker) live.ready.then(() => live.worker.postMessage({ type: "reload" }), () => {});
    return;
  }
  const done = waiting.get(msg.id);
  if (!done) return;
  waiting.delete(msg.id);
  role.pending--;
  if (msg.memory > RECYCLE_BYTES) role.recycle = true;
  if (msg.ok === false) done.reject(new Error(msg.message || msg.error || "failed"));
  else done.resolve(msg);
  recycleIfIdle(role);
}

/** Replace `role`'s worker with a fresh one, if it's grown too big and has
nothing left to answer: the only way to give its WASM memory back. */
function recycleIfIdle(role) {
  if (!role.recycle || role.pending > 0) return;
  const old = role.worker;
  console.info(`thingmaker: starting a fresh ${role.name} worker (the old one's memory had grown past ` +
    `${Math.round(RECYCLE_BYTES / (1024 * 1024))}MB)`);
  start(role).catch((e) => console.error(`thingmaker: the fresh ${role.name} worker didn't start`, e));
  old.terminate();
}

/** Connect to the folder and start the workers (once). */
export function ready() {
  if (!starting) {
    starting = (async () => {
      folder = await connect();
      document.title = `thingmaker - ${folder.name}`;
      await Promise.all([start(engine), start(live)]);
    })();
  }
  return starting;
}

async function ask(role, message, transfer = []) {
  // (A fresh worker may be starting in place of a recycled one - or start while this waits.)
  let workerReady;
  do {
    workerReady = role.ready;
    await workerReady;
  } while (workerReady !== role.ready);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject, role });
    role.pending++;
    role.worker.postMessage({ ...message, id }, transfer);
  });
}

async function call(route, body = {}, query = {}) {
  await ready();
  return (await ask(engine, { route, body, query })).result;
}

function remember(path) {
  try {
    localStorage.setItem(LAST_DESIGN, path);
  } catch (e) {
    // not remembered, then
  }
}

export async function get(path, params = {}) {
  if (path === "/api/startup") {
    let last = null;
    try {
      last = localStorage.getItem(LAST_DESIGN);
    } catch (e) {
      last = null;
    }
    const startup = await call("GET /api/startup");
    // Open the design worked on last time, if it's still there.
    if (last) {
      try {
        const found = await call("GET /api/browse", {}, { dir: last.replace(/\/[^/]*$/, "") || "/", filter: "json" });
        if (found.entries.some((e) => e.path === last)) startup.designPath = last;
      } catch (e) {
        // start with a new design
      }
    }
    return startup;
  }
  return call(`GET ${path}`, {}, params);
}

export async function post(path, body = {}) {
  if (path === "/api/build") return startBuild(body);
  if (path === "/api/build/stop") return stopBuild(body.id);
  const result = await call(`POST ${path}`, body);
  if ((path === "/api/open" || path === "/api/save") && result.path) remember(result.path);
  return result;
}

/** Copy a file from this computer into the folder's images/ (or uploads/). */
export async function upload(file, to = "uploads") {
  const bytes = await file.arrayBuffer();
  return (await ask(engine, { route: "POST /api/upload", body: { name: file.name, to, bytes }, query: {} }, [bytes])).result.path;
}

export async function stlFile(path) {
  return call("GET /api/stl", {}, { path });
}

/** The live build of a design: {parts, problems}. */
export async function liveBuild(design) {
  await ready();
  try {
    const msg = await ask(live, { type: "live", design });
    return { parts: msg.parts, problems: msg.problems };
  } catch (e) {
    return { parts: [], problems: [`The model couldn't be built: ${e.message}`] };
  }
}

// -- Build: a worker of its own, so Stop ends it straight away --

const builds = new Map();
let buildSeq = 0;

function finish(run, status) {
  if (run.status) return;
  run.status = status;
  run.worker.terminate();
  if (run.handlers) run.handlers.end(status);
}

async function startBuild({ design, path }) {
  await ready();
  if (!design.cases.length) return { ok: false, message: "Nothing to build - add a case first" };
  const id = String(++buildSeq);
  // (As lib/builder.js's outputStem(): a design not saved yet is named after it.)
  const stem = path ? path.replace(/^.*\//, "").replace(/\.[^.]*$/, "") : String(design.name || "").trim() ? fileStem(design.name) : "untitled";
  const [w, started] = worker(BUILDER, folder.handle);
  const run = { worker: w, lines: [], handlers: null, status: null };
  builds.set(id, run);
  w.addEventListener("message", (e) => {
    if (e.data.type === "line") {
      run.lines.push(e.data.text);
      if (run.handlers) run.handlers.line(e.data.text);
    } else if (e.data.type === "end") finish(run, e.data.status);
  });
  started.then(() => w.postMessage({ type: "build", design, path }), (e) => {
    run.lines.push(`ERROR: ${e.message}`);
    finish(run, { result: "failed" });
  });
  return { ok: true, id, outDir: `/output/${stem}` };
}

function stopBuild(id) {
  const run = builds.get(String(id));
  if (run) finish(run, { result: "stopped" });
  return { ok: true };
}

export function buildEvents(id, handlers) {
  const run = builds.get(String(id));
  if (!run) return handlers.end({ result: "failed" });
  run.handlers = handlers;
  for (const line of run.lines) handlers.line(line);
  if (run.status) handlers.end(run.status);
}

// -- the folder --

/** A picture chosen in the folder (/images/x.png), as it's written into the
design: relative to the folder (images/x.png), as the Node version writes
them too. */
export function storedPicturePath(path) {
  return storedPath(path);
}

/** Where in the folder to start looking for a picture a design names. */
export function pictureFolder(path) {
  return candidates(path)[0] || "/images/";
}

/** File > Fonts...: resolves to true if fonts were added to the folder
(they're used once thingmaker starts again). */
export async function manageFonts() {
  await ready();
  return fonts.manageFonts(folder.handle);
}

/** File > Import design...: resolves to {path, meta} for the design
brought into the folder (meta if subassemblies came in with it), or null. */
export async function importDesign() {
  await ready();
  return importer.importDesign(call);
}

/** File > Import subassembly...: resolves to the new meta, or null. */
export async function importSubassemblies() {
  await ready();
  return importer.importSubassemblies(call);
}

/** The name of the folder thingmaker is working in (the browser doesn't
tell a page where on the computer it is). */
export function folderName() {
  return folder ? folder.name : "";
}

/** The folder thingmaker is working in: {handle, name} (the poster maker
works in it directly). */
export async function folderHandle() {
  await ready();
  return folder;
}

/** Choose another folder (or confirm this one), and start again on it. */
export async function changeFolder() {
  const chosen = await connect({ change: true });
  if (folder && !(await chosen.handle.isSameEntry(folder.handle))) location.reload();
  else folder = chosen;
}
