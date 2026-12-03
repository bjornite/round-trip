import { attachSoundtrack } from "/audio/controller.js";
import { stepCamera } from "/shared/camera.js";
import { ARENA, EFFECTS } from "/shared/constants.js";
import { pickToast } from "/shared/toasts.js";
import { createWorld, drawArena, fillScores, playerFocus } from "/render.js";
import { startSnow } from "/snow.js";

const $ = (id) => document.getElementById(id);
const canvas = $("game");
const spark = $("spark");
const world = createWorld();
const samples = [];
const sentAt = new Map();

let token = localStorage.getItem("round-trip-token");
if (!token) {
  token = crypto.randomUUID().replace(/-/g, "");
  localStorage.setItem("round-trip-token", token);
}
$("name").value = localStorage.getItem("round-trip-name") || "";

let ws = null;
let joined = false;
let meId = null;
let rtt = null;
let seq = 0;
let lastSteer = null;
let lastSent = 0;
let toastTimer = 0;
let toastFollow = 0;
const keys = { left: false, right: false };
const pads = { left: false, right: false };
const touch = { left: false, right: false };

const CAMERA_KEY = "round-trip-camera";
let cameraMode = localStorage.getItem(CAMERA_KEY) === "full" ? "full" : "chase";
const cam = { x: ARENA.w / 2, y: ARENA.h / 2, scale: 1, ready: false };
let lastPaint = 0;

const soundtrack = attachSoundtrack("play", {
  toggle: $("sound-toggle"),
  volume: $("sound-volume"),
  volumeLabel: $("sound-volume-label"),
});

startSnow($("snow"));
requestAnimationFrame(paint);
connect();
setInterval(pushInput, 50);
setInterval(ping, 200);
setInterval(sampleSpark, 200);

$("gate").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("name").value.trim();
  if (!name) return;
  localStorage.setItem("round-trip-name", name);
  joined = true;
  $("gate-err").textContent = "";
  sendJoin();
});

$("help-btn").addEventListener("click", () => {
  const list = $("help-list");
  list.replaceChildren();
  for (const effect of Object.values(EFFECTS)) {
    const row = document.createElement("div");
    row.className = "help-row";
    const code = document.createElement("b");
    code.textContent = effect.attack ? `${effect.short} hit` : effect.short;
    const text = document.createElement("span");
    text.textContent = `${effect.name}. ${effect.summary}`;
    row.append(code, text);
    list.append(row);
  }
  $("help").showModal();
});

bindHold($("pad-left"), (down) => { pads.left = down; $("pad-left").classList.toggle("held", down); });
bindHold($("pad-right"), (down) => { pads.right = down; $("pad-right").classList.toggle("held", down); });
bindHold($("touch-left"), (down) => { touch.left = down; });
bindHold($("touch-right"), (down) => { touch.right = down; });
paintCameraButton();
$("ready-start").addEventListener("click", () => sendReady("start"));
$("ready-cancel").addEventListener("click", () => sendReady("cancel"));
$("camera-toggle").addEventListener("click", (event) => {
  event.preventDefault();
  event.stopPropagation();
  cameraMode = cameraMode === "full" ? "chase" : "full";
  localStorage.setItem(CAMERA_KEY, cameraMode);
  paintCameraButton();
});

function paintCameraButton() {
  const chase = cameraMode !== "full";
  const button = $("camera-toggle");
  button.textContent = chase ? "Whole arena" : "Follow me";
  button.setAttribute("aria-pressed", chase ? "true" : "false");
  button.setAttribute("aria-label", chase ? "Show the whole arena" : "Follow your worm");
}

addEventListener("keydown", (event) => {
  if (event.target?.closest?.("input, textarea")) return;
  if (event.key === "ArrowLeft" || event.key === "a" || event.key === "A") keys.left = true;
  if (event.key === "ArrowRight" || event.key === "d" || event.key === "D") keys.right = true;
  if (["ArrowLeft", "ArrowRight", " "].includes(event.key)) event.preventDefault();
});
addEventListener("keyup", (event) => {
  if (event.key === "ArrowLeft" || event.key === "a" || event.key === "A") keys.left = false;
  if (event.key === "ArrowRight" || event.key === "d" || event.key === "D") keys.right = false;
});
addEventListener("blur", () => {
  keys.left = keys.right = false;
});

function bindHold(el, set) {
  el.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    el.setPointerCapture?.(event.pointerId);
    set(true);
  });
  const up = () => set(false);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}

function steer() {
  const left = keys.left || pads.left || touch.left;
  const right = keys.right || pads.right || touch.right;
  if (left && !right) return -1;
  if (right && !left) return 1;
  return 0;
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}`);
  setConn("connecting");
  ws.addEventListener("open", () => {
    setConn("ok");
    if (joined) sendJoin();
  });
  ws.addEventListener("message", (event) => onMessage(JSON.parse(event.data)));
  ws.addEventListener("close", () => {
    setConn("bad");
    setTimeout(connect, 700);
  });
  ws.addEventListener("error", () => {});
}

function sendJoin() {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({
    type: "join",
    role: "play",
    name: $("name").value.trim() || localStorage.getItem("round-trip-name") || "Guest",
    token,
  }));
}

function onMessage(msg) {
  if (msg.type === "pong" && typeof msg.t === "number") {
    rtt = performance.now() - msg.t;
    return;
  }
  if (msg.type === "error") {
    $("gate-err").textContent = msg.message;
    if (!meId) $("gate").hidden = false;
    return;
  }
  if (msg.type === "welcome") {
    if (msg.role === "play") {
      meId = msg.id;
      joined = true;
      $("gate").hidden = true;
      $("me-name").textContent = msg.name;
      $("swatch").style.background = msg.color;
      localStorage.setItem("round-trip-name", msg.name);
    } else {
      $("gate").hidden = false;
    }
    return;
  }
  if (msg.type !== "state") return;
  world.apply(msg);
  paintHud(msg);
  fillScores($("round-list"), msg.roundBoard, "round");
  $("phase").textContent = phaseLabel(msg);
  paintReady(msg);
  const banner = $("banner");
  const line = bannerText(msg);
  banner.hidden = !line;
  banner.textContent = line || "";
  if (msg.events?.length) {
    const toast = pickToast(msg.events, msg.hud?.name || $("me-name").textContent);
    if (toast?.text) showToast(toast);
  }
  soundtrack.sync({ ...msg, meName: msg.hud?.name || $("me-name").textContent });
  if (msg.hud?.appliedSeq && sentAt.has(msg.hud.appliedSeq)) {
    /* client observation is available; the displayed figure uses the server age */
  }
}

function phaseLabel(msg) {
  if (msg.phase === "arming") return `Starting in ${msg.countdown}s`;
  if (msg.phase === "countdown") return `Round ${msg.round} · ${msg.countdown}`;
  if (msg.phase === "playing") return `Round ${msg.round} · ${msg.alive} live`;
  if (msg.phase === "ended") return msg.winner ? `${msg.winner.name} takes it` : "Round over";
  return msg.round ? `Lobby · after round ${msg.round}` : "Lobby";
}

function paintReady(msg) {
  const bar = $("ready-bar");
  const start = $("ready-start");
  const cancel = $("ready-cancel");
  const note = $("ready-note");
  const open = msg.phase === "lobby" || msg.phase === "ended" || msg.phase === "arming";
  if (!meId || !open) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const mine = msg.arming && msg.arming.id === meId;
  if (msg.phase === "arming") {
    start.hidden = true;
    cancel.hidden = !!mine;
    note.textContent = mine
      ? `You started it · ${msg.countdown}s. Anyone else can cancel.`
      : `${msg.arming?.name || "Someone"} started a round · ${msg.countdown}s`;
  } else {
    start.hidden = false;
    cancel.hidden = true;
    note.textContent = msg.phase === "ended"
      ? "Scoreboard's up. Start the next round when you like."
      : "Anyone can start. Someone else can cancel.";
  }
}

function sendReady(action) {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: "ready", action }));
}

function bannerText(msg) {
  if (!msg.hud) return "";
  if (msg.hud.waiting) return "You're in for the next round.";
  if (msg.phase === "playing" && msg.hud.alive === false) return "You're out this round. The trail stays.";
  if (msg.phase === "lobby") return "";
  if (msg.phase === "arming") return "";
  return "";
}

function paintHud(msg) {
  const hud = msg.hud;
  if (!hud) return;
  const oneWay = (rtt || 0) / 2;
  const latency = oneWay + (hud.addedDelayMs || 0) + (hud.bloatHoldMs || 0);
  const input = (hud.inputToMoveMs || 0) + oneWay;
  $("me-name").textContent = hud.name;
  $("swatch").style.background = hud.color;
  $("me-score").textContent = String(hud.sessionScore);
  const roundBit = hud.roundRank ? `#${hud.roundRank} this round` : "Sitting out";
  const nightBit = hud.sessionRank ? `#${hud.sessionRank} tonight` : "";
  $("me-rank").textContent = [nightBit, roundBit].filter(Boolean).join(" · ");
  setStat("st-rtt", formatMs(rtt));
  setStat("st-lat", `${Math.round(latency)} ms`, latency > 180);
  setStat("st-jit", `${hud.jitterMs} ms`, hud.jitterMs > 40);
  setStat("st-loss", `${Math.round(hud.loss * 100)}%`, hud.loss > 0.05);
  setStat("st-in", `${Math.round(input)} ms`, input > 180);
  setStat("st-dq", String(hud.deltaQ), hud.deltaQ > 120);
  paintStrip(hud, latency);
  const chips = $("chips");
  chips.replaceChildren();
  for (const effect of hud.effects || []) {
    const spec = EFFECTS[effect.id];
    const chip = document.createElement("span");
    chip.className = `chip ${spec?.joke ? "joke" : spec?.attack ? "attack" : "buff"}`;
    const left = effect.ms == null ? "armed" : `${Math.max(1, Math.ceil(effect.ms / 1000))}s`;
    const from = effect.from && effect.from !== hud.name ? ` · ${effect.from}` : "";
    chip.textContent = `${spec?.name || effect.id} ${left}${from}`;
    chips.append(chip);
  }
  if (!(hud.effects || []).length) {
    const quiet = document.createElement("span");
    quiet.className = "fine";
    quiet.textContent = "Pipe is clean.";
    chips.append(quiet);
  }
}

function paintStrip(hud, latency) {
  $("strip-swatch").style.background = hud.color || "transparent";
  $("strip-score").textContent = String(hud.sessionScore ?? 0);
  const lat = $("strip-lat");
  lat.textContent = `${Math.round(latency)}`;
  lat.classList.toggle("warn", latency > 180);
  const jit = $("strip-jit");
  jit.textContent = `${hud.jitterMs}`;
  jit.classList.toggle("warn", hud.jitterMs > 40);
  const loss = $("strip-loss");
  loss.textContent = `${Math.round(hud.loss * 100)}%`;
  loss.classList.toggle("warn", hud.loss > 0.05);
  const box = $("strip-effects");
  box.replaceChildren();
  for (const effect of hud.effects || []) box.append(effectIcon(effect));
}

function effectIcon(effect) {
  const spec = EFFECTS[effect.id] || {};
  const kind = spec.joke ? "joke" : spec.attack ? "debuff" : "buff";
  const total = spec.ms || 0;
  const frac = effect.ms == null || total <= 0 ? 1 : Math.max(0, Math.min(1, effect.ms / total));
  const radius = 14;
  const circ = 2 * Math.PI * radius;
  const wrap = document.createElement("div");
  wrap.className = `fx-icon ${kind}`;
  const from = effect.from && effect.from !== $("me-name").textContent ? ` from ${effect.from}` : "";
  wrap.title = `${spec.name || effect.id}${from}`;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 36 36");
  svg.setAttribute("aria-hidden", "true");
  const bg = document.createElementNS(svg.namespaceURI, "circle");
  bg.setAttribute("cx", "18");
  bg.setAttribute("cy", "18");
  bg.setAttribute("r", String(radius));
  bg.setAttribute("class", "ring-bg");
  const fg = document.createElementNS(svg.namespaceURI, "circle");
  fg.setAttribute("cx", "18");
  fg.setAttribute("cy", "18");
  fg.setAttribute("r", String(radius));
  fg.setAttribute("class", "ring");
  fg.setAttribute("stroke-dasharray", `${(frac * circ).toFixed(2)} ${circ.toFixed(2)}`);
  svg.append(bg, fg);
  const label = document.createElement("b");
  label.textContent = spec.short || "•";
  wrap.append(svg, label);
  return wrap;
}

function formatMs(value) {
  if (value == null) return "—";
  if (value < 1) return "<1 ms";
  return `${Math.round(value)} ms`;
}

function setStat(id, text, warn) {
  const node = $(id);
  node.textContent = text;
  node.classList.toggle("warn", !!warn);
}

function sampleSpark() {
  const hud = world.state?.hud;
  if (!hud) return;
  const latency = (rtt || 0) / 2 + (hud.addedDelayMs || 0) + (hud.bloatHoldMs || 0);
  samples.push(latency);
  if (samples.length > 50) samples.shift();
  const ctx = spark.getContext("2d");
  const w = spark.width;
  const h = spark.height;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(139,150,255,0.25)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, h - 8);
  ctx.lineTo(w, h - 8);
  ctx.stroke();
  if (samples.length < 2) return;
  const max = Math.max(80, ...samples);
  const coords = samples.map((value, index) => {
    const x = (index / (samples.length - 1)) * (w - 12) + 6;
    const y = 8 + (1 - value / max) * (h * 0.62);
    return [x, y];
  });
  ctx.beginPath();
  coords.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.lineTo(coords[coords.length - 1][0], h - 6);
  ctx.lineTo(coords[0][0], h - 6);
  ctx.closePath();
  ctx.fillStyle = samples[samples.length - 1] > 180 ? "rgba(255,92,115,0.18)" : "rgba(139,150,255,0.18)";
  ctx.fill();
  ctx.beginPath();
  coords.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = samples[samples.length - 1] > 180 ? "#FF5C73" : "#C5CDFF";
  ctx.lineWidth = 3;
  ctx.stroke();
}

function showToast(toast) {
  const el = $("toast");
  const text = typeof toast === "string" ? toast : toast.text;
  const big = typeof toast === "object" && toast.big;
  const follow = typeof toast === "object" ? toast.follow : null;
  el.textContent = text;
  el.classList.toggle("big", !!big);
  el.classList.remove("follow");
  clearTimeout(toastTimer);
  clearTimeout(toastFollow);
  if (follow) {
    toastTimer = setTimeout(() => {
      el.textContent = follow;
      el.classList.remove("big");
      el.classList.add("follow");
      toastFollow = setTimeout(() => {
        el.textContent = "";
        el.classList.remove("follow");
      }, 2200);
    }, 1500);
    return;
  }
  toastTimer = setTimeout(() => {
    el.textContent = "";
    el.classList.remove("big");
  }, 2800);
}

function pushInput() {
  if (!ws || ws.readyState !== 1 || !meId) return;
  const value = steer();
  const due = performance.now() - lastSent > 90;
  if (value === lastSteer && !due) return;
  seq += 1;
  sentAt.set(seq, performance.now());
  if (sentAt.size > 80) sentAt.delete(sentAt.keys().next().value);
  ws.send(JSON.stringify({ type: "input", seq, steer: value }));
  lastSteer = value;
  lastSent = performance.now();
}

function ping() {
  if (!ws || ws.readyState !== 1) return;
  const payload = { type: "ping", t: performance.now() };
  if (rtt != null) payload.rtt = Math.round(rtt);
  ws.send(JSON.stringify(payload));
}

function setConn(mode) {
  const node = $("conn");
  node.classList.remove("ok", "bad");
  if (mode === "ok") node.classList.add("ok");
  if (mode === "bad") node.classList.add("bad");
  node.querySelector("span").textContent = mode === "ok" ? "Linked" : mode === "bad" ? "Reconnecting" : "Linking";
}

function paint(now) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const width = canvas.clientWidth || 1;
  const height = canvas.clientHeight || 1;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const dt = lastPaint ? now - lastPaint : 16;
  lastPaint = now;
  const focus = playerFocus(world, meId, now);
  const phase = world.state?.phase;
  const inRound = phase === "countdown" || phase === "playing" || phase === "ended" || phase === "arming";
  const view = stepCamera(cam, {
    mode: cameraMode,
    width,
    height,
    targetX: focus ? focus.x : ARENA.w / 2,
    targetY: focus ? focus.y : ARENA.h / 2,
    follow: !!focus && inRound,
    dt,
  });
  drawArena(canvas.getContext("2d"), world, width, height, dpr, {
    meId,
    labels: view.chase || width > 700,
    view,
  });
  requestAnimationFrame(paint);
}

addEventListener("contextmenu", (event) => {
  if (event.target.closest(".touch, .pads")) event.preventDefault();
});
