import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { start } from "../server/index.js";

const NAMES = [
  "Ping", "Trace", "Syn", "Ack", "Nat", "Dhcp", "Dns", "Tls",
  "Quic", "Bgp", "Ospf", "Arp", "Icmp", "Vlan", "Mtu",
];

function openPlayer(url, name, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const errors = [];
    const inbox = [];
    ws.on("error", (error) => errors.push(error));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "error") errors.push(new Error(msg.message));
      inbox.push(msg);
    });
    ws.on("open", () => {
      ws.send(JSON.stringify({ type: "join", role: "play", name, token }));
      resolve({ ws, errors, name, inbox });
    });
    ws.on("unexpected-response", () => reject(new Error(`rejected ${name}`)));
  });
}

test("fifteen bots play three rounds without errors", { timeout: 45000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "round-trip-bots-"));
  const info = await start({
    port: 0,
    pin: "2468",
    log: false,
    dataDir: dir,
    seed: 21,
    roundLimitMs: 3500,
    countdownTicks: 8,
    endTicks: 6,
  });
  const url = `ws://127.0.0.1:${info.port}`;
  const bots = [];
  try {
    for (let i = 0; i < 15; i++) {
      bots.push(await openPlayer(url, NAMES[i], `bot${i}tokenX`));
    }
    let latest = null;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`bots did not finish 3 rounds (last ${latest?.phase} round ${latest?.round})`)),
        25000,
      );
      const seen = new Set();
      const consider = (msg) => {
        if (msg.type !== "state") return;
        latest = msg;
        if (msg.phase === "lobby" && msg.round < 3) {
          const key = `start-${msg.round}`;
          if (!seen.has(key)) {
            seen.add(key);
            bots[0].ws.send(JSON.stringify({ type: "admin", pin: "2468", action: "start" }));
          }
        }
        if (msg.round >= 3 && msg.phase === "lobby") {
          clearTimeout(timer);
          for (const pump of pumps) clearInterval(pump);
          resolve(msg);
        }
      };
      const pumps = bots.map((bot) => setInterval(() => {
        while (bot.inbox.length) consider(bot.inbox.shift());
      }, 20));
      for (const bot of bots) {
        bot.steerTimer = setInterval(() => {
          if (bot.ws.readyState !== 1) return;
          const roll = Math.random();
          const steer = roll < 0.42 ? -1 : roll < 0.84 ? 1 : 0;
          bot.seq = (bot.seq || 0) + 1;
          bot.ws.send(JSON.stringify({ type: "input", seq: bot.seq, steer }));
          if (bot.seq % 4 === 0) {
            bot.ws.send(JSON.stringify({ type: "ping", t: Date.now(), rtt: 12 }));
          }
        }, 70);
      }
    });

    for (const bot of bots) assert.equal(bot.errors.length, 0, bot.errors[0]?.message);
    const rows = info.store.rows();
    assert.ok(rows.length >= 1);
    assert.ok(rows.some((row) => row.score > 0));
    assert.equal(info.game.round >= 3, true);
  } finally {
    for (const bot of bots) {
      clearInterval(bot.steerTimer);
      try { bot.ws.close(); } catch { /* ignore */ }
    }
    await info.close();
  }

  const again = await start({
    port: 0,
    pin: "2468",
    log: false,
    dataDir: dir,
    seed: 22,
    roundLimitMs: 3500,
    countdownTicks: 5,
    endTicks: 5,
  });
  try {
    const board = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${again.port}`);
      const timer = setTimeout(() => reject(new Error("no restarted board")), 5000);
      ws.on("open", () => ws.send(JSON.stringify({ type: "join", role: "spectate" })));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "state" && msg.leaderboard?.length) {
          clearTimeout(timer);
          ws.close();
          resolve(msg.leaderboard);
        }
      });
      ws.on("error", reject);
    });
    assert.ok(board.some((row) => row.score > 0));
    assert.ok(fs.existsSync(path.join(dir, "leaderboard.json")));
  } finally {
    await again.close();
  }
});
