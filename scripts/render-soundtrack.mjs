/**
 * Bounce the procedural cues through headless Chrome's OfflineAudioContext.
 *
 *   node scripts/render-soundtrack.mjs [output-dir]
 *
 * Writes 16-bit stereo WAVs: lobby (~20s), round (~20s, intensity opens halfway),
 * sting (the whole fanfare), and a round bed with the five impairment glitches.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { start } from "../server/index.js";

const outDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), "round-trip-cues"));
const cues = [
  ["lobby", 20],
  ["round", 20],
  ["sting", 6],
  ["impairments", 20],
];

const server = await start({ port: 0, log: false });
const debugPort = 9200 + Math.floor(Math.random() * 700);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "round-trip-chrome-"));
const chrome = spawn(
  "google-chrome",
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { stdio: "ignore" },
);

let socket;
try {
  await waitFor(`http://127.0.0.1:${debugPort}/json/version`);
  const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((res) => res.json());
  const page = targets.find((target) => target.type === "page");
  if (!page?.webSocketDebuggerUrl) throw new Error("Chrome did not expose a page target");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  let seq = 0;
  const events = [];
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
      return;
    }
    if (message.method) {
      for (const waiter of events) waiter(message);
    }
  });
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });

  function send(method, params = {}) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  await send("Page.enable");
  await send("Runtime.enable");
  const loaded = new Promise((resolve) => {
    const waiter = (message) => {
      if (message.method === "Page.loadEventFired") {
        events.splice(events.indexOf(waiter), 1);
        resolve();
      }
    };
    events.push(waiter);
  });
  await send("Page.navigate", { url: `http://127.0.0.1:${server.port}/` });
  await loaded;

  fs.mkdirSync(outDir, { recursive: true });
  const report = [];
  for (const [kind, seconds] of cues) {
    const expression = `import("/audio/offline.js").then(async (mod) => {
      const rendered = await mod.renderCue(${JSON.stringify(kind)}, ${seconds});
      return {
        peak: rendered.peak,
        rms: rendered.rms,
        clipped: rendered.clipped,
        windows: rendered.windows,
        seconds: rendered.seconds,
        b64: mod.arrayBufferToBase64(rendered.wav),
      };
    })`;
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      timeout: 120000,
    });
    if (result.exceptionDetails) {
      const text = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
      throw new Error(`${kind} failed: ${text}`);
    }
    const value = result.result?.value;
    if (!value?.b64) throw new Error(`${kind} returned no audio`);
    if (!(value.peak > 0.02)) throw new Error(`${kind} looks silent (peak ${value.peak})`);
    const file = path.join(outDir, `${kind}.wav`);
    fs.writeFileSync(file, Buffer.from(value.b64, "base64"));
    report.push({
      kind,
      seconds,
      peak: Number(value.peak.toFixed(3)),
      rms: Number(value.rms.toFixed(4)),
      clipped: value.clipped,
      windows: value.windows,
      bytes: fs.statSync(file).size,
      file,
    });
    console.log(`${kind}  peak ${value.peak.toFixed(3)}  rms ${value.rms.toFixed(4)}  clipped ${value.clipped}  ${value.windows.join(" ")}`);
  }
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
} finally {
  try { socket?.close(); } catch { /* already closed */ }
  chrome.kill("SIGKILL");
  await server.close();
  await new Promise((resolve) => setTimeout(resolve, 200));
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    /* Chrome can still be releasing the profile after the render has been written. */
  }
}

async function waitFor(url) {
  const started = Date.now();
  let last = "not up";
  while (Date.now() - started < 20000) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      last = `${res.status}`;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Chrome debugger did not answer at ${url} (${last})`);
}
