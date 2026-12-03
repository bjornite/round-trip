import { attachSoundtrack } from "/audio/controller.js";
import { createWorld, drawArena, fillScores } from "/render.js";
import { pickToast } from "/shared/toasts.js";
import { startSnow } from "/snow.js";

const $ = (id) => document.getElementById(id);
const canvas = $("game");
const world = createWorld();
const feed = [];
let ws = null;
let toastTimer = 0;
let toastFollow = 0;
const soundtrack = attachSoundtrack("screen", {
  hint: $("sound-hint"),
  mute: $("sound-mute"),
  volume: $("volume"),
  volumeLabel: $("volume-label"),
});

const pin = new URLSearchParams(location.search).get("pin");
if (pin) {
  $("host-strip").hidden = false;
  $("start").addEventListener("click", () => admin("start"));
  $("drop").addEventListener("click", () => admin("drop"));
}

startSnow($("snow"));
requestAnimationFrame(paint);
connect();
loadJoin();

function loadJoin() {
  fetch("/api/join")
    .then((res) => res.json())
    .then((info) => { $("join-url").textContent = info.url; })
    .catch(() => { $("join-url").textContent = location.origin + "/"; });
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}`);
  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({ type: "join", role: "spectate" }));
  });
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type !== "state") return;
    world.apply(msg);
    fillScores($("tonight"), msg.leaderboard, "night");
    fillScores($("round-list"), msg.roundBoard, "round");
    $("phase").textContent = phaseLabel(msg);
    $("alive").textContent = msg.phase === "playing" ? `${msg.alive} live` : "";
    if (msg.events?.length) pushFeed(msg.events);
    soundtrack.sync(msg);
  });
  ws.addEventListener("close", () => setTimeout(connect, 700));
  ws.addEventListener("error", () => {});
}

function phaseLabel(msg) {
  if (msg.phase === "arming") {
    const who = msg.arming?.name ? ` · ${msg.arming.name}` : "";
    return `Starting in ${msg.countdown}s${who}`;
  }
  if (msg.phase === "countdown") return `Round ${msg.round} · ${msg.countdown}`;
  if (msg.phase === "playing") {
    const left = msg.roundLeftMs == null ? "" : ` · ${Math.ceil(msg.roundLeftMs / 1000)}s`;
    return `Round ${msg.round}${left}`;
  }
  if (msg.phase === "ended") return msg.winner ? `${msg.winner.name} wins round ${msg.round}` : "Round over";
  return msg.round ? "Between rounds" : "Waiting to start";
}

function pushFeed(events) {
  for (const text of events) feed.unshift(text);
  while (feed.length > 6) feed.pop();
  const list = $("feed");
  list.replaceChildren();
  for (const text of feed) {
    const li = document.createElement("li");
    li.textContent = text;
    list.append(li);
  }
  const toast = pickToast(events, null);
  if (toast?.text) showToast(toast);
}

function showToast(toast) {
  const el = $("toast");
  el.textContent = toast.text;
  el.classList.toggle("big", !!toast.big);
  el.classList.remove("follow");
  clearTimeout(toastTimer);
  clearTimeout(toastFollow);
  if (toast.follow) {
    toastTimer = setTimeout(() => {
      el.textContent = toast.follow;
      el.classList.remove("big");
      el.classList.add("follow");
      toastFollow = setTimeout(() => {
        el.textContent = "";
        el.classList.remove("follow");
      }, 2400);
    }, 1600);
    return;
  }
  toastTimer = setTimeout(() => {
    el.textContent = "";
    el.classList.remove("big");
  }, 3200);
}

function admin(action) {
  if (!ws || ws.readyState !== 1 || !pin) return;
  ws.send(JSON.stringify({ type: "admin", pin, action }));
}

function paint() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const width = canvas.clientWidth || 1;
  const height = canvas.clientHeight || 1;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  drawArena(canvas.getContext("2d"), world, width, height, dpr, { labels: true });
  requestAnimationFrame(paint);
}
