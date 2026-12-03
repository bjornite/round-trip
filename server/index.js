import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import QRCode from "qrcode";
import { WebSocketServer } from "ws";
import { MAX_PLAYERS, TICK_HZ } from "../shared/constants.js";
import { buildState, frameFor, peekFull, takeEvents } from "./snapshot.js";
import {
  abortToLobby,
  addPlayer,
  createGame,
  disconnectPlayer,
  enqueueInput,
  forceEnd,
  reconnectPlayer,
  cancelReady,
  requestReady,
  spawnBurst,
  startRound,
  step,
} from "./sim.js";
import { createStore } from "./store.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PUBLIC = path.join(ROOT, "public");
const SHARED = path.join(ROOT, "shared");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

export function start(options = {}) {
  const port = Number(options.port ?? process.env.PORT ?? 4317);
  const pin = String(options.pin ?? process.env.HOST_PIN ?? randomPin());
  const dataFile =
    options.dataFile ||
    path.join(options.dataDir || process.env.DATA_DIR || path.join(ROOT, "data"), "leaderboard.json");
  const game = createGame({
    seed: options.seed ?? (Date.now() % 1_000_000_000),
    pickups: options.pickups,
    gaps: options.gaps,
    roundLimitMs: options.roundLimitMs,
    countdownTicks: options.countdownTicks,
    endTicks: options.endTicks,
  });
  const store = createStore(dataFile);
  const clients = new Set();
  const origin = process.hrtime.bigint();
  const wall = () => Number(process.hrtime.bigint() - origin) / 1e6;

  const server = http.createServer((req, res) => {
    handleHttp(req, res, pin).catch((error) => {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(error?.message || "error");
    });
  });

  const wss = new WebSocketServer({ server, maxPayload: 16 * 1024, perMessageDeflate: false });

  wss.on("connection", (ws) => {
    const client = {
      ws,
      player: null,
      role: "pending",
      epoch: 0,
      sent: new Map(),
      needsFull: true,
    };
    clients.add(client);
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      handleMessage(client, msg);
    });
    ws.on("close", () => {
      clients.delete(client);
      if (client.player?.socket === ws) disconnectPlayer(game, client.player);
    });
    ws.on("error", () => {});
  });

  function handleMessage(client, msg) {
    if (msg.type === "ping") {
      const rtt = Number(msg.rtt);
      if (client.player && Number.isFinite(rtt) && rtt >= 0 && rtt <= 10000) {
        client.player.rttMs = rtt;
      }
      send(client.ws, { type: "pong", t: msg.t });
      return;
    }
    if (msg.type === "join") {
      join(client, msg);
      return;
    }
    if (msg.type === "input" && client.player?.alive) {
      enqueueInput(game, client.player, {
        seq: Number(msg.seq) || 0,
        steer: msg.steer,
        recvMs: game.nowMs,
      });
      return;
    }
    if (msg.type === "ready" && client.player) {
      if (msg.action === "cancel") cancelReady(game, client.player);
      else requestReady(game, client.player);
      return;
    }
    if (msg.type === "admin") {
      if (!pinOk(pin, msg.pin)) {
        send(client.ws, { type: "error", message: "That host PIN doesn't match." });
        return;
      }
      if (msg.action === "start") startRound(game);
      else if (msg.action === "end") forceEnd(game);
      else if (msg.action === "reset") {
        abortToLobby(game);
        store.reset();
      } else if (msg.action === "drop") spawnBurst(game, 4);
      else return;
      send(client.ws, { type: "admin-ok", action: msg.action });
      return;
    }
  }

  function join(client, msg) {
    if (msg.role === "spectate") {
      client.role = "spectate";
      client.player = null;
      client.needsFull = true;
      send(client.ws, { type: "welcome", role: "spectate" });
      pushState(client, true);
      return;
    }
    const token = cleanToken(msg.token) || randomToken();
    const name = uniqueName(game, sanitizeName(msg.name), token);
    let player = game.players.find((p) => p.token === token);
    if (!player && game.players.length >= MAX_PLAYERS) {
      const victim = [...game.players]
        .filter((p) => !p.connected)
        .sort((a, b) => (a.disconnectedAt ?? 0) - (b.disconnectedAt ?? 0))[0];
      if (victim) {
        if (victim.socket) {
          try { victim.socket.close(4001, "slot"); } catch { /* ignore */ }
        }
        game.players = game.players.filter((p) => p !== victim);
      }
    }
    if (!player && game.players.length >= MAX_PLAYERS) {
      client.role = "spectate";
      client.player = null;
      send(client.ws, {
        type: "error",
        message: "The arena is full (15). You're watching until a seat frees.",
      });
      send(client.ws, { type: "welcome", role: "spectate" });
      pushState(client, true);
      return;
    }
    if (!player) player = addPlayer(game, { token, name });
    else {
      reconnectPlayer(player);
      if (game.phase === "lobby" || game.phase === "ended" || game.phase === "arming") {
        player.waiting = false;
      }
    }
    if (player.socket && player.socket !== client.ws) {
      try { player.socket.close(4000, "replaced"); } catch { /* ignore */ }
    }
    player.socket = client.ws;
    client.player = player;
    client.role = "play";
    client.needsFull = true;
    send(client.ws, {
      type: "welcome",
      role: "play",
      id: player.id,
      token,
      name: player.name,
      color: player.color,
    });
    pushState(client, true);
  }

  function pushState(client, fresh) {
    if (client.ws.readyState !== 1) return;
    const frame = fresh ? peekFull(game) : frameFor(game, client);
    if (fresh) {
      client.epoch = game.epoch;
      client.needsFull = false;
      client.sent = new Map(game.players.map((p) => [p.id, p.render.at(-1)?.n || 0]));
    }
    send(client.ws, buildState(game, store, client.player, frame));
  }

  function broadcast() {
    const events = takeEvents(game);
    for (const client of clients) {
      if (client.ws.readyState !== 1) continue;
      if (client.role === "pending") continue;
      if (client.ws.bufferedAmount > 64_000) {
        client.needsFull = true;
        continue;
      }
      const frame = frameFor(game, client);
      frame.events = events;
      send(client.ws, buildState(game, store, client.player, frame));
    }
  }

  let running = true;
  let acc = 0;
  let last = wall();
  let timer = null;
  const stepMs = 1000 / TICK_HZ;

  function loop() {
    if (!running) return;
    const now = wall();
    acc += Math.min(120, now - last);
    last = now;
    let stepped = false;
    let guard = 0;
    while (acc >= stepMs && guard < 4) {
      try {
        step(game);
      } catch (error) {
        console.error("tick failed", error);
      }
      acc -= stepMs;
      guard += 1;
      stepped = true;
    }
    if (acc > stepMs * 8) acc = stepMs * 8;
    if (stepped) {
      if (game.pendingCommit) {
        store.commit(game.pendingCommit);
        game.pendingCommit = null;
      }
      broadcast();
    }
    timer = setTimeout(loop, 5);
  }
  timer = setTimeout(loop, 5);

  function close() {
    running = false;
    if (timer) clearTimeout(timer);
    for (const client of clients) {
      try { client.ws.close(); } catch { /* ignore */ }
    }
    wss.close();
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => {
      const actual = server.address().port;
      const info = {
        port: actual,
        pin,
        game,
        store,
        close,
        urls: describe(actual),
      };
      if (options.quiet !== true && options.log !== false) printBanner(info);
      resolve(info);
    });
  });
}

function send(ws, payload) {
  if (ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function sanitizeName(raw) {
  const text = String(raw ?? "")
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 16);
  return text || "Guest";
}

function uniqueName(game, name, token) {
  const self = game.players.find((p) => p.token === token);
  let next = name;
  let n = 2;
  while (game.players.some((p) => p !== self && p.name.toLowerCase() === next.toLowerCase())) {
    const suffix = ` ${n++}`;
    next = `${name.slice(0, Math.max(1, 16 - suffix.length))}${suffix}`;
  }
  return next;
}

function cleanToken(token) {
  const text = String(token ?? "");
  return /^[a-zA-Z0-9_-]{8,64}$/.test(text) ? text : null;
}

function randomToken() {
  return `t${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
}

function randomPin() {
  return String(1000 + Math.floor(Math.random() * 9000));
}

function pinOk(expected, given) {
  const a = Buffer.from(String(expected));
  const b = Buffer.from(String(given ?? ""));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function lanAddresses() {
  const found = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list || []) {
      const v4 = entry.family === "IPv4" || entry.family === 4;
      if (v4 && !entry.internal) found.push(entry.address);
    }
  }
  return found;
}

function describe(port) {
  const lan = lanAddresses();
  const host = lan[0] || "127.0.0.1";
  const base = `http://${host}:${port}`;
  return {
    local: `http://127.0.0.1:${port}`,
    lan: lan.map((ip) => `http://${ip}:${port}`),
    join: `${base}/`,
    screen: `${base}/screen`,
    host: `${base}/host`,
  };
}

function printBanner({ port, pin, urls }) {
  const lan = urls.lan.length ? urls.lan.map((url) => `  LAN      ${url}`).join("\n") : "  LAN      (no external IPv4 — use a hotspot or the deploy notes)";
  console.log(`
Round Trip  ·  Achtung, die Latency
CUJO AI holiday party

  Local    ${urls.local}
${lan}
  Screen   ${urls.screen}
  Host     ${urls.host}
  PIN      ${pin}

Phones on the same Wi-Fi open the LAN URL.
Put /screen on the projector. The PIN starts rounds and resets scores.
Listening on 0.0.0.0:${port}
`);
}

async function handleHttp(req, res, pin) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (url.pathname === "/api/join") {
    const origin = publicOrigin(req);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ url: `${origin}/`, screen: `${origin}/screen`, host: `${origin}/host` }));
    return;
  }
  if (url.pathname === "/qr.svg") {
    const svg = await QRCode.toString(`${publicOrigin(req)}/`, {
      type: "svg",
      margin: 1,
      color: { dark: "#07091A", light: "#FFFFFF" },
    });
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" });
    res.end(svg);
    return;
  }
  const routed =
    url.pathname === "/" ? "/index.html" :
    url.pathname === "/screen" ? "/screen.html" :
    url.pathname === "/host" ? "/host.html" :
    url.pathname;
  const root = routed.startsWith("/shared/") ? SHARED : PUBLIC;
  const rel = routed.startsWith("/shared/") ? routed.slice("/shared/".length) : routed.replace(/^\/+/, "");
  const file = safeFile(root, rel);
  if (!file) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  const body = fs.readFileSync(file);
  const ext = path.extname(file);
  res.writeHead(200, {
    "content-type": MIME[ext] || "application/octet-stream",
    "cache-control": "no-store",
  });
  res.end(body);
  void pin;
}

function publicOrigin(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "127.0.0.1").split(",")[0].trim();
  return `${proto}://${host}`;
}

function safeFile(root, rel) {
  const decoded = decodeURIComponent(rel).replace(/\0/g, "");
  const full = path.resolve(root, decoded);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  try {
    if (!fs.statSync(full).isFile()) return null;
  } catch {
    return null;
  }
  return full;
}

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirect) {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
