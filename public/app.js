"use strict";

const STORAGE_KEY = "meowdoku_state_v1";
const EMPTY = 0;
const MARK = 1;
const KOALA = 2;
const DOUBLE_TAP_MS = 320;
const UNDO_LIMIT = 500;

const $ = (id) => document.getElementById(id);
const grid = $("grid");

let levels = [];
let level = null;      // active level
let board = [];        // flat array of EMPTY / MARK / KOALA (manual input only)
let cells = [];        // cell buttons, same order as board
let conflicts = new Set();
let mode = "x";
let drag = null;       // the pointer gesture in progress
let lastTap = null;    // for double-tap detection
const undoStacks = new Map(); // level id -> snapshots (in memory only)

// ---------- persistence ----------

const state = loadState();

function loadState() {
  const fresh = { completed: [], streak: 0, lastSolved: null, activeLevelId: null, boards: {}, autoX: false };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved || typeof saved !== "object") return fresh;
    const merged = { ...fresh, ...saved };
    if (!Array.isArray(merged.completed)) merged.completed = [];
    if (!merged.boards || typeof merged.boards !== "object") merged.boards = {};
    return merged;
  } catch {
    return fresh;
  }
}

function saveState() {
  if (level) {
    state.activeLevelId = level.id;
    if (board.some((v) => v !== EMPTY)) state.boards[level.id] = board.join("");
    else delete state.boards[level.id];
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or blocked: keep playing, progress just is not saved.
  }
}

// ---------- streak (consecutive days with at least one solve) ----------

function dayKey(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function currentStreak() {
  return state.lastSolved === dayKey() || state.lastSolved === dayKey(-1) ? state.streak : 0;
}

// ---------- rules ----------

function attacks(a, b) {
  const n = level.size;
  const ar = Math.floor(a / n), ac = a % n;
  const br = Math.floor(b / n), bc = b % n;
  return ar === br || ac === bc || level.regions[ar][ac] === level.regions[br][bc] ||
    (Math.abs(ar - br) <= 1 && Math.abs(ac - bc) <= 1);
}

const koalas = () => board.flatMap((v, i) => (v === KOALA ? [i] : []));

// Auto-X is derived from the koalas on the board rather than stored, so
// removing a koala (or undoing) removes exactly the marks it caused.
function isAutoMarked(i, placed = koalas()) {
  return state.autoX && board[i] !== KOALA && placed.some((k) => attacks(k, i));
}

function isSolved() {
  return koalas().length === level.size && conflicts.size === 0;
}

// ---------- rendering ----------

function buildGrid() {
  const n = level.size;
  grid.style.setProperty("--n", n);
  cells = board.map((_, i) => {
    const r = Math.floor(i / n), c = i % n;
    const region = level.regions[r][c];
    const el = document.createElement("button");
    el.type = "button";
    el.className = `cell r${region}`;
    el.classList.toggle("last-col", c === n - 1);
    el.classList.toggle("last-row", r === n - 1);
    el.classList.toggle("edge-right", c < n - 1 && level.regions[r][c + 1] !== region);
    el.classList.toggle("edge-bottom", r < n - 1 && level.regions[r + 1][c] !== region);
    el.dataset.index = i;
    return el;
  });
  grid.replaceChildren(...cells);
}

function render() {
  const n = level.size;
  const placed = koalas();
  const bad = new Set(placed.filter((a) => placed.some((b) => a !== b && attacks(a, b))));

  cells.forEach((el, i) => {
    const auto = isAutoMarked(i, placed);
    const koala = board[i] === KOALA;
    const x = !koala && (board[i] === MARK || auto);
    el.classList.toggle("koala", koala);
    el.classList.toggle("x", x);
    el.classList.toggle("auto", auto && board[i] === EMPTY);
    el.classList.toggle("conflict", bad.has(i));
    if (bad.has(i) && !conflicts.has(i)) restartAnimation(el, "shake");
    if (!bad.has(i)) el.classList.remove("shake");
    el.setAttribute("aria-label",
      `Row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}, color ${level.regions[Math.floor(i / n)][i % n] + 1}: ` +
      (koala ? "koala" : x ? "marked" : "empty") + (bad.has(i) ? ", conflict" : ""));
  });
  conflicts = bad;

  $("status").textContent = isSolved() ? "Solved!" : bad.size ? "Those koalas clash." : `${placed.length} / ${n} koalas`;
  $("undo").disabled = !undoStacks.get(level.id)?.length;
  $("streak").textContent = currentStreak();
  $("solved").textContent = levels.filter((l) => state.completed.includes(l.id)).length;
  const done = state.completed.includes(level.id) ? " ✓" : "";
  $("level-button").textContent = `${level.size}×${level.size} ${level.difficulty} · ${level.id.split("-")[1]}${done}`;
  const index = levels.indexOf(level);
  $("prev").disabled = index === 0;
  $("next").disabled = index === levels.length - 1;
}

function restartAnimation(el, name) {
  el.classList.remove(name);
  void el.offsetWidth; // force reflow so the animation replays
  el.classList.add(name);
}

// ---------- moves ----------

function pushUndo(snapshot) {
  if (snapshot.every((v, i) => v === board[i])) return;
  if (!undoStacks.has(level.id)) undoStacks.set(level.id, []);
  const stack = undoStacks.get(level.id);
  stack.push(snapshot);
  if (stack.length > UNDO_LIMIT) stack.shift();
}

// Call after any change to the board: redraws, saves and checks for a win.
function commit(wasSolved) {
  render();
  if (!wasSolved && isSolved()) recordWin();
  saveState();
}

function recordWin() {
  if (!state.completed.includes(level.id)) state.completed.push(level.id);
  if (state.lastSolved !== dayKey()) {
    state.streak = currentStreak() + 1;
    state.lastSolved = dayKey();
  }
  render();
  $("win-text").textContent = `Day streak: ${state.streak}`;
  const dialog = $("win-dialog");
  dialog.returnValue = "";
  dialog.showModal();
}

function toggleKoala(i) {
  board[i] = board[i] === KOALA ? EMPTY : KOALA;
}

// A single tap in X mode: empty <-> X. Koalas and auto-marks are left alone.
function toggleMark(i) {
  if (board[i] === KOALA || (board[i] === EMPTY && isAutoMarked(i))) return;
  board[i] = board[i] === MARK ? EMPTY : MARK;
}

function tap(i) {
  const now = performance.now();
  const wasSolved = isSolved();
  const before = board.slice();

  if (mode === "koala") {
    toggleKoala(i);
    pushUndo(before);
    lastTap = null;
  } else if (lastTap && lastTap.index === i && lastTap.levelId === level.id && now - lastTap.time < DOUBLE_TAP_MS) {
    // Second tap: replace what the first tap did, as a single undo step.
    const { original, pushed } = lastTap;
    if (pushed) undoStacks.get(level.id).pop();
    board = original.slice();
    toggleKoala(i);
    pushUndo(original);
    lastTap = null;
  } else {
    // Apply at once so single taps never lag while waiting for a second one.
    toggleMark(i);
    pushUndo(before);
    lastTap = { index: i, levelId: level.id, time: now, original: before, pushed: board[i] !== before[i] };
  }
  commit(wasSolved);
}

function undo() {
  const previous = undoStacks.get(level.id)?.pop();
  if (!previous) return;
  const wasSolved = isSolved();
  board = previous;
  lastTap = null;
  commit(wasSolved);
}

function restart() {
  const before = board.slice();
  board.fill(EMPTY);
  pushUndo(before);
  lastTap = null;
  commit(false);
}

// ---------- pointer input ----------

function cellAt(x, y) {
  const rect = grid.getBoundingClientRect();
  const col = Math.floor(((x - rect.left - grid.clientLeft) / grid.clientWidth) * level.size);
  const row = Math.floor(((y - rect.top - grid.clientTop) / grid.clientHeight) * level.size);
  if (row < 0 || col < 0 || row >= level.size || col >= level.size) return null;
  return row * level.size + col;
}

// Swipes only ever paint or erase X marks; koalas are never touched.
function paint(i) {
  if (board[i] === KOALA || isAutoMarked(i)) return;
  board[i] = drag.paintValue;
}

grid.addEventListener("pointerdown", (e) => {
  if (!level || drag || !e.isPrimary || e.button !== 0) return;
  const start = cellAt(e.clientX, e.clientY);
  if (start === null) return;
  e.preventDefault();
  grid.setPointerCapture(e.pointerId);
  drag = {
    id: e.pointerId, start, x: e.clientX, y: e.clientY, painting: false,
    paintValue: board[start] === MARK ? EMPTY : MARK,
    before: board.slice(),
  };
});

grid.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.painting) {
    const here = cellAt(e.clientX, e.clientY);
    if (here === null || here === drag.start) return;
    drag.painting = true;
    lastTap = null;
    paint(drag.start);
  }
  // Sample along the path so a fast swipe does not skip cells.
  const step = grid.clientWidth / level.size / 4;
  const steps = Math.max(1, Math.ceil(Math.hypot(e.clientX - drag.x, e.clientY - drag.y) / step));
  for (let s = 1; s <= steps; s++) {
    const i = cellAt(drag.x + ((e.clientX - drag.x) * s) / steps, drag.y + ((e.clientY - drag.y) * s) / steps);
    if (i !== null) paint(i);
  }
  drag.x = e.clientX;
  drag.y = e.clientY;
  render();
});

function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { painting, start, before } = drag;
  drag = null;
  if (painting) {
    pushUndo(before);
    commit(false);
  } else if (e.type === "pointerup") {
    tap(start);
  }
}

grid.addEventListener("pointerup", endDrag);
grid.addEventListener("pointercancel", endDrag);
grid.addEventListener("lostpointercapture", endDrag);
grid.addEventListener("contextmenu", (e) => e.preventDefault());

// Keyboard: Enter/Space act like a tap in the current mode, K places a koala.
grid.addEventListener("keydown", (e) => {
  const i = Number(e.target.dataset.index);
  if (!Number.isInteger(i) || !["Enter", " ", "k", "K"].includes(e.key)) return;
  e.preventDefault();
  const wasSolved = isSolved();
  const before = board.slice();
  if (mode === "koala" || e.key.toLowerCase() === "k") toggleKoala(i);
  else toggleMark(i);
  pushUndo(before);
  commit(wasSolved);
});

// ---------- levels and controls ----------

function openLevel(next) {
  level = next;
  const n = level.size;
  const saved = state.boards[level.id];
  board = typeof saved === "string" && saved.length === n * n && /^[012]+$/.test(saved)
    ? [...saved].map(Number)
    : new Array(n * n).fill(EMPTY);
  drag = null;
  lastTap = null;
  conflicts = new Set();
  buildGrid();
  render();
  saveState();
}

function step(delta) {
  const next = levels[levels.indexOf(level) + delta];
  if (next) openLevel(next);
}

function showLevels() {
  const groups = Map.groupBy
    ? Map.groupBy(levels, (l) => `${l.size}×${l.size} ${l.difficulty}`)
    : levels.reduce((m, l) => {
      const key = `${l.size}×${l.size} ${l.difficulty}`;
      return m.set(key, [...(m.get(key) || []), l]);
    }, new Map());

  $("level-list").replaceChildren(...[...groups].flatMap(([title, list]) => {
    const heading = document.createElement("h3");
    heading.textContent = title;
    const box = document.createElement("div");
    box.className = "group";
    box.append(...list.map((l) => {
      const button = document.createElement("button");
      const done = state.completed.includes(l.id);
      button.type = "button";
      button.textContent = Number(l.id.split("-")[1]) + (done ? " ✓" : "");
      button.classList.toggle("done", done);
      button.classList.toggle("active", l === level);
      button.addEventListener("click", () => {
        $("levels-dialog").close();
        openLevel(l);
      });
      return button;
    }));
    return [heading, box];
  }));
  $("levels-dialog").showModal();
  $("level-list").querySelector(".active")?.scrollIntoView({ block: "center" });
}

function setMode(next) {
  mode = next;
  lastTap = null;
  $("mode-x").setAttribute("aria-pressed", mode === "x");
  $("mode-koala").setAttribute("aria-pressed", mode === "koala");
}

async function start() {
  try {
    const response = await fetch("./levels.json");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    levels = (await response.json()).levels;
  } catch (error) {
    $("level-button").textContent = "Unavailable";
    $("status").textContent = "Could not load levels. Reload to try again.";
    console.error(error);
    return;
  }

  $("prev").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));
  $("level-button").addEventListener("click", showLevels);
  $("undo").addEventListener("click", undo);
  $("restart").addEventListener("click", restart);
  $("mode-x").addEventListener("click", () => setMode("x"));
  $("mode-koala").addEventListener("click", () => setMode("koala"));
  $("auto-x").checked = state.autoX;
  $("auto-x").addEventListener("change", (e) => {
    state.autoX = e.target.checked;
    lastTap = null;
    render();
    saveState();
  });
  $("win-dialog").addEventListener("close", (e) => {
    if (e.target.returnValue === "next") step(1);
  });
  // Refresh the streak if the app is resumed on a later day.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });

  setMode("x");
  openLevel(levels.find((l) => l.id === state.activeLevelId) || levels[0]);
}

start();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch((error) => console.error(error));
}
