import { createWorld, drawArena, fillScores } from "/render.js";
import { startSnow } from "/snow.js";

const $ = (id) => document.getElementById(id);
const canvas = $("game");
const world = createWorld();
const feed = [];
let ws = null;
let audio = null;
let soundOn = false;

const pin = new URLSearchParams(location.search).get("pin");
if (pin) {
  $("host-strip").hidden = false;
  $("start").addEventListener("click", () => admin("start"));
  $("drop").addEventListener("click", () => admin("drop"));
  $("sound").addEventListener("click", () => {
    soundOn = !soundOn;
    if (soundOn && !audio) audio = new AudioContext();
    if (audio?.state === "suspended") audio.resume();
    $("sound").textContent = soundOn ? "Sound on" : "Sound";
  });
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
  });
  ws.addEventListener("close", () => setTimeout(connect, 700));
  ws.addEventListener("error", () => {});
}

function phaseLabel(msg) {
  if (msg.phase === "countdown") return `Round ${msg.round} · ${msg.countdown}`;
  if (msg.phase === "playing") {
    const left = msg.roundLeftMs == null ? "" : ` · ${Math.ceil(msg.roundLeftMs / 1000)}s`;
    return `Round ${msg.round}${left}`;
  }
  if (msg.phase === "ended") return msg.winner ? `${msg.winner.name} wins round ${msg.round}` : "Round over";
  return msg.round ? "Between rounds" : "Waiting for the host";
}

function pushFeed(events) {
  for (const text of events) {
    feed.unshift(text);
    if (/crashed|hit the wall|takes the round|is live/.test(text)) blip(text);
  }
  while (feed.length > 6) feed.pop();
  const list = $("feed");
  list.replaceChildren();
  for (const text of feed) {
    const li = document.createElement("li");
    li.textContent = text;
    list.append(li);
  }
  $("toast").textContent = feed[0] || "";
}

function blip(text) {
  if (!soundOn || !audio) return;
  const crash = /crashed|wall|offline/.test(text);
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = crash ? "triangle" : "sine";
  osc.frequency.value = crash ? 140 : 520;
  gain.gain.value = 0.03;
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start();
  gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + (crash ? 0.18 : 0.12));
  osc.stop(audio.currentTime + 0.2);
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
