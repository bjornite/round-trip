import { attachSoundtrack } from "/audio/controller.js";
import { fillScores } from "/render.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const saved = sessionStorage.getItem("round-trip-pin") || params.get("pin") || "";
$("pin").value = saved;

let ws = null;
let confirmReset = false;
let note = "";
let noteUntil = 0;

const soundtrack = attachSoundtrack("host", { toggle: $("music") });

$("start").addEventListener("click", () => send("start"));
$("end").addEventListener("click", () => send("end"));
$("drop").addEventListener("click", () => send("drop"));
$("reset").addEventListener("click", () => {
  if (!confirmReset) {
    confirmReset = true;
    $("reset").textContent = "Tap again to wipe scores";
    setTimeout(() => {
      confirmReset = false;
      $("reset").textContent = "Reset tonight's scores";
    }, 2500);
    return;
  }
  confirmReset = false;
  $("reset").textContent = "Reset tonight's scores";
  send("reset");
});

connect();
fetch("/api/join")
  .then((res) => res.json())
  .then((info) => { $("join").textContent = info.url; })
  .catch(() => {});

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}`);
  ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "join", role: "spectate" })));
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "error") $("status").textContent = msg.message;
    if (msg.type === "admin-ok") {
      const notes = {
        start: "Round started.",
        end: "Round ended.",
        drop: "Four packets dropped on the field.",
        reset: "Tonight's scores are cleared.",
      };
      note = notes[msg.action] || "Done.";
      noteUntil = Date.now() + 2500;
    }
    if (msg.type === "state") {
      fillScores($("tonight"), msg.leaderboard, "night");
      const label = msg.phase === "playing"
        ? `Round ${msg.round} · ${msg.alive} still in`
        : msg.phase === "arming"
          ? `Players starting in ${msg.countdown}s${msg.arming?.name ? ` · ${msg.arming.name}` : ""}`
          : msg.phase === "countdown"
            ? `Round ${msg.round} countdown`
            : msg.phase === "ended"
              ? "Between the cheer and the next start"
              : "Lobby";
      const extra = Date.now() < noteUntil ? `${note} ` : "";
      $("status").textContent = `${extra}${label}`;
      soundtrack.sync(msg);
    }
  });
  ws.addEventListener("close", () => setTimeout(connect, 700));
  ws.addEventListener("error", () => {});
}

function send(action) {
  const pin = $("pin").value.trim();
  if (!pin) {
    $("status").textContent = "Enter the host PIN from the server console.";
    return;
  }
  sessionStorage.setItem("round-trip-pin", pin);
  if (!ws || ws.readyState !== 1) {
    $("status").textContent = "Not linked to the server yet.";
    return;
  }
  ws.send(JSON.stringify({ type: "admin", pin, action }));
}
