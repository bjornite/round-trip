import assert from "node:assert/strict";
import test from "node:test";
import { createController } from "../public/audio/controller.js";
import { createEngine } from "../public/audio/engine.js";
import {
  CUES,
  IMPAIRMENT_EFFECTS,
  ROUND_BPM_MAX,
  ROUND_BPM_MIN,
  eventsAt,
  loadSettings,
  newImpairmentEffects,
  normalizeSettings,
  playerSfx,
  roundIntensity,
  selectCue,
} from "../public/audio/logic.js";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

function field(count, alive, effectsFor = () => []) {
  const players = [];
  for (let i = 0; i < count; i++) {
    players.push({
      id: `p${i}`,
      inRound: true,
      waiting: false,
      alive: i < alive,
      effects: effectsFor(i),
    });
  }
  return players;
}

function countVoice(cue, intensity, voice) {
  let total = 0;
  for (let step = 0; step < CUES[cue].steps; step++) {
    total += eventsAt(cue, step, intensity).filter((event) => event.voice === voice).length;
  }
  return total;
}

function param(initial = 0) {
  const audioParam = {
    value: initial,
    events: [],
    setValueAtTime(value, time) {
      audioParam.value = value;
      audioParam.events.push({ op: "set", v: value, t: time });
      return audioParam;
    },
    linearRampToValueAtTime(value, time) {
      audioParam.value = value;
      audioParam.events.push({ op: "linear", v: value, t: time });
      return audioParam;
    },
    exponentialRampToValueAtTime(value, time) {
      audioParam.value = value;
      audioParam.events.push({ op: "expo", v: value, t: time });
      return audioParam;
    },
    cancelScheduledValues(time) {
      audioParam.events.push({ op: "cancel", t: time });
      return audioParam;
    },
    setTargetAtTime(value, time, constant) {
      audioParam.value = value;
      audioParam.events.push({ op: "target", v: value, t: time, c: constant });
      return audioParam;
    },
  };
  return audioParam;
}

function mockContext() {
  const nodes = [];
  function make(kind) {
    const node = {
      kind,
      connections: [],
      connect(dest) {
        node.connections.push(dest);
        return dest;
      },
      disconnect() {},
      start(time, offset, duration) {
        node.started = time;
        node.offset = offset;
        node.duration = duration;
      },
      stop(time) {
        node.stopped = time;
      },
    };
    nodes.push(node);
    return node;
  }
  return {
    currentTime: 0,
    sampleRate: 44100,
    destination: { kind: "destination" },
    nodes,
    createGain() {
      const node = make("gain");
      node.gain = param(1);
      return node;
    },
    createOscillator() {
      const node = make("osc");
      node.frequency = param(440);
      node.detune = param(0);
      node.type = "sine";
      return node;
    },
    createBiquadFilter() {
      const node = make("filter");
      node.frequency = param(350);
      node.Q = param(1);
      node.gain = param(0);
      node.type = "lowpass";
      return node;
    },
    createDelay() {
      const node = make("delay");
      node.delayTime = param(0);
      return node;
    },
    createWaveShaper() {
      const node = make("waveshaper");
      node.curve = null;
      return node;
    },
    createConvolver() {
      return make("convolver");
    },
    createDynamicsCompressor() {
      const node = make("compressor");
      node.threshold = param(-24);
      node.knee = param(30);
      node.ratio = param(12);
      node.attack = param(0.003);
      node.release = param(0.25);
      return node;
    },
    createBufferSource() {
      return make("buffer");
    },
    createBuffer(channels, length, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        getChannelData: (index) => data[index],
      };
    },
  };
}

function fakeEngine() {
  const api = {
    cues: [],
    effects: [],
    sfx: [],
    muted: true,
    volume: 1,
    setCue(id, intensity) {
      api.cues.push({ id, intensity });
    },
    setIntensity(intensity) {
      api.intensity = intensity;
    },
    setMuted(muted) {
      api.muted = muted;
    },
    setVolume(volume) {
      api.volume = volume;
    },
    triggerImpairment(name) {
      api.effects.push(name);
      return true;
    },
    triggerSfx(kind) {
      api.sfx.push(kind);
      return true;
    },
    scheduleUntil() {},
    stop() {},
  };
  return api;
}

class FakeAudioContext {
  constructor() {
    this.state = "suspended";
    this.currentTime = 0;
    this.sampleRate = 44100;
    this.destination = {};
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
}

function controllerFor(role, storage, engines) {
  return createController({
    role,
    storage,
    audioContext: FakeAudioContext,
    createEngine() {
      const engine = fakeEngine();
      engines.push(engine);
      return engine;
    },
  });
}

test("cue tempos and the three arrangements", () => {
  assert.equal(CUES.lobby.bpm, 95);
  assert.ok(CUES.round.bpm >= ROUND_BPM_MIN && CUES.round.bpm <= ROUND_BPM_MAX);
  assert.equal(CUES.sting.once, true);
  assert.equal(CUES.lobby.once, false);
  assert.ok(countVoice("lobby", 0.4, "bell") >= 16);
  assert.ok(countVoice("lobby", 0.4, "chime") > 0);
  assert.ok(countVoice("lobby", 0.4, "bass") > 0);
  assert.equal(countVoice("round", 0.4, "lead"), 0);
  assert.ok(countVoice("round", 0.7, "lead") > 0);
  assert.ok(countVoice("round", 0.95, "lead") > countVoice("round", 0.7, "lead"));
  assert.ok(countVoice("round", 0.95, "bass") > countVoice("round", 0.4, "bass"));
  assert.ok(countVoice("round", 0.95, "hat") > countVoice("round", 0.3, "hat"));
  assert.equal(countVoice("sting", 1, "cymbal"), 1);
  const stingLead = [];
  for (let step = 0; step < CUES.sting.steps; step++) {
    for (const event of eventsAt("sting", step, 1)) {
      if (event.voice === "chime") stingLead.push(event.midi);
    }
  }
  assert.ok(stingLead.at(-1) >= stingLead[0]);
});

test("selectCue follows phase and the alive count", () => {
  assert.deepEqual(selectCue({ phase: "lobby" }), { id: "lobby", intensity: 0.4 });
  assert.equal(selectCue({ phase: "arming", alive: 0, players: [] }).id, "round");
  assert.equal(selectCue({}).id, "lobby");
  assert.equal(selectCue({ phase: "ended", winner: { name: "Ada" } }).id, "sting");

  const full = field(15, 15);
  const countdown = selectCue({ phase: "countdown", alive: 15, players: full });
  assert.equal(countdown.id, "round");
  assert.ok(countdown.intensity <= 0.48);

  const crowded = selectCue({ phase: "playing", alive: 15, players: full });
  assert.equal(crowded.id, "round");
  assert.ok(crowded.intensity < 0.5);

  const mid = selectCue({ phase: "playing", alive: 8, players: field(15, 8) });
  assert.ok(mid.intensity > crowded.intensity);
  assert.ok(mid.intensity < 0.9);

  const duel = selectCue({ phase: "playing", alive: 2, players: field(15, 2) });
  assert.ok(duel.intensity > mid.intensity);

  const last = selectCue({ phase: "playing", alive: 1, players: field(15, 1) });
  assert.equal(last.intensity, 1);
  assert.ok(roundIntensity(1, 15) > roundIntensity(15, 15));

  const back = selectCue({ phase: "lobby", round: 2, alive: 0, players: field(15, 0) });
  assert.equal(back.id, "lobby");
});

test("impairment ids map to one short musical degradation", () => {
  assert.deepEqual(IMPAIRMENT_EFFECTS, {
    latency: "tapeStop",
    jitter: "pitchWobble",
    loss: "stutter",
    bloat: "muffleBurst",
    ddos: "bitcrush",
  });
  for (const id of ["overclock", "drift", "qos", "fec", "teleport", "route", "firewall", "edge", "ghost", "trim", "hole", "bandwidth"]) {
    assert.equal(IMPAIRMENT_EFFECTS[id], undefined);
  }

  const prev = [];
  const latency = ["p0:latency", "p1:latency"];
  assert.deepEqual(newImpairmentEffects(prev, latency), ["tapeStop"]);
  assert.deepEqual(newImpairmentEffects(latency, latency), []);

  const mixed = ["p2:jitter", "p3:ddos", "p4:qos", "p5:overclock"];
  assert.deepEqual(newImpairmentEffects(latency, [...latency, ...mixed]), ["bitcrush", "pitchWobble"]);

  const crowd = Array.from({ length: 14 }, (_, i) => `p${i}:ddos`);
  assert.deepEqual(newImpairmentEffects([], crowd), ["bitcrush"]);
});

test("player sfx is personal: pickup, hit, and crash", () => {
  const hit = playerSfx({
    events: [
      "Sam took QoS fast lane",
      "Alex landed Latency spike on Sam",
      "Sam 2 hit the wall",
      "Alex flooded the arena",
    ],
    name: "Sam",
    prevEffects: [],
    effects: [],
  });
  assert.deepEqual(hit, ["pickup", "hit"]);

  assert.deepEqual(
    playerSfx({ events: ["Sam hit the wall"], name: "Sam", prevEffects: [], effects: [] }),
    ["crash"],
  );
  assert.deepEqual(
    playerSfx({ events: ["Sam crashed into Alex"], name: "Sam", prevEffects: [], effects: [] }),
    ["crash"],
  );
  assert.deepEqual(
    playerSfx({ events: ["Sam crossed their own trail"], name: "Sam", prevEffects: [], effects: [] }),
    ["crash"],
  );
  assert.deepEqual(
    playerSfx({
      events: ["Sam landed Jitter on Alex"],
      name: "Sam",
      prevEffects: [],
      effects: [{ id: "qos" }],
    }),
    [],
  );
  assert.deepEqual(
    playerSfx({
      events: [],
      name: "Sam",
      prevEffects: [],
      effects: [{ id: "overclock" }, { id: "firewall" }],
    }),
    ["hit"],
  );
  assert.deepEqual(
    playerSfx({
      events: ["Sam is hit by Packet loss"],
      name: "Sam",
      prevEffects: ["loss"],
      effects: [{ id: "loss" }],
    }),
    ["hit"],
  );
  assert.deepEqual(
    playerSfx({
      events: ["Sam took Bandwidth · +1000 Mbps!"],
      name: "Sam",
      prevEffects: [],
      effects: [{ id: "bandwidth" }],
    }),
    ["jackpot"],
  );
});

test("mute and volume defaults are per surface and remembered", () => {
  assert.equal(normalizeSettings(null, "screen").muted, false);
  assert.equal(normalizeSettings(null, "play").muted, true);
  assert.equal(normalizeSettings(null, "host").muted, true);
  assert.equal(normalizeSettings({ volume: 4 }, "play").volume, 1);
  assert.equal(normalizeSettings({ volume: -1, muted: false }, "play").muted, false);
  assert.equal(normalizeSettings({ volume: "loud" }, "screen").volume, normalizeSettings(null, "screen").volume);

  const storage = memoryStorage({ "round-trip-play-audio": "not-json" });
  assert.equal(loadSettings(storage, "play").muted, true);

  const screen = [];
  const play = [];
  const screenCtl = controllerFor("screen", storage, screen);
  const playCtl = controllerFor("play", storage, play);
  screenCtl.setVolume(0.25);
  screenCtl.setMuted(true);
  playCtl.setVolume(0.4);
  assert.equal(controllerFor("screen", storage, []).getSettings().volume, 0.25);
  assert.equal(controllerFor("screen", storage, []).getSettings().muted, true);
  assert.equal(controllerFor("play", storage, []).getSettings().volume, 0.4);
  assert.equal(controllerFor("play", storage, []).getSettings().muted, true);
  assert.equal(controllerFor("host", storage, []).getSettings().muted, true);
});

test("the controller changes cue with the round and degrades on new attacks", async () => {
  const storage = memoryStorage();
  const engines = [];
  const screen = controllerFor("screen", storage, engines);
  const quiet = screen.sync({ phase: "lobby", alive: 0, players: [] });
  assert.equal(quiet.played, false);
  assert.equal(engines.length, 0);

  await screen.unlock();
  const lobby = screen.sync({ phase: "lobby", alive: 0, players: field(4, 0) });
  assert.equal(lobby.cue.id, "lobby");
  assert.equal(engines[0].cues.at(-1).id, "lobby");
  assert.equal(engines[0].muted, false);

  const players = field(10, 10);
  const live = screen.sync({ phase: "playing", alive: 10, players });
  assert.equal(live.cue.id, "round");
  assert.ok(live.cue.intensity < 0.6);

  players[1].effects = [{ id: "bloat", ms: 6000 }];
  const bloated = screen.sync({ phase: "playing", alive: 10, players });
  assert.deepEqual(bloated.emerged, ["muffleBurst"]);
  assert.deepEqual(engines[0].effects, ["muffleBurst"]);
  assert.deepEqual(engines[0].sfx, []);

  const again = screen.sync({ phase: "playing", alive: 9, players: field(10, 9, (i) => (i === 1 ? [{ id: "bloat" }] : [])) });
  assert.deepEqual(again.emerged, []);
  assert.equal(engines[0].effects.length, 1);
  assert.ok(engines[0].cues.at(-1).intensity > live.cue.intensity);

  const ended = screen.sync({ phase: "ended", alive: 1, players, winner: { name: "Ada" } });
  assert.equal(ended.cue.id, "sting");
  const between = screen.sync({ phase: "lobby", alive: 0, players });
  assert.equal(between.cue.id, "lobby");

  screen.setMuted(true);
  players[0].effects = [{ id: "loss" }];
  const muted = screen.sync({ phase: "playing", alive: 8, players });
  assert.equal(muted.played, false);
  assert.equal(engines[0].effects.length, 1);
  assert.equal(engines[0].muted, true);
});

test("a player hears their own pipe and their own sfx, and stays muted until asked", async () => {
  const storage = memoryStorage();
  const engines = [];
  const play = controllerFor("play", storage, engines);
  await play.unlock();
  const players = field(3, 3, (i) => (i === 0 ? [{ id: "latency" }] : []));
  const silent = play.sync({
    phase: "playing",
    alive: 3,
    players,
    events: ["Sam took Edge cache", "Sam hit the wall"],
    hud: { name: "Sam", effects: [{ id: "jitter" }] },
    meName: "Sam",
  });
  assert.equal(silent.played, false);
  assert.deepEqual(silent.sfx, ["pickup", "crash", "hit"]);
  assert.equal(engines[0].cues.length, 0);
  assert.equal(engines[0].sfx.length, 0);

  play.setMuted(false);
  const on = play.sync({
    phase: "playing",
    alive: 3,
    players,
    events: ["Alex landed Packet loss on Sam"],
    hud: { name: "Sam", effects: [{ id: "jitter" }, { id: "loss" }] },
    meName: "Sam",
  });
  assert.equal(on.played, true);
  assert.equal(engines[0].cues.at(-1).id, "round");
  assert.deepEqual(on.emerged, ["stutter"]);
  assert.ok(!engines[0].effects.includes("tapeStop"));
  assert.deepEqual(engines[0].sfx, ["hit"]);
});

test("a rejected autoplay resume leaves the soundtrack locked", async () => {
  class RejectingContext {
    constructor() {
      this.state = "suspended";
      this.currentTime = 0;
      this.destination = {};
      this.sampleRate = 44100;
    }
    resume() {
      return Promise.reject(new Error("gesture"));
    }
  }
  const engines = [];
  const screen = createController({
    role: "screen",
    storage: memoryStorage(),
    audioContext: RejectingContext,
    createEngine() {
      const engine = fakeEngine();
      engines.push(engine);
      return engine;
    },
  });
  assert.equal(await screen.unlock(), null);
  assert.equal(screen.isUnlocked(), false);
  assert.equal(engines.length, 0);
});

test("host music defaults off and follows the room cue when switched on", async () => {
  const engines = [];
  const host = controllerFor("host", memoryStorage(), engines);
  await host.unlock();
  host.sync({ phase: "countdown", alive: 6, players: field(6, 6) });
  assert.equal(engines[0].cues.length, 0);
  host.toggleMuted();
  const armed = host.sync({ phase: "countdown", alive: 6, players: field(6, 6) });
  assert.equal(armed.cue.id, "round");
  assert.equal(host.getSettings().muted, false);
  host.toggleMuted();
  assert.equal(host.getSettings().muted, true);
});

test("the engine schedules on a timer and renders the mapped glitches", () => {
  const ctx = mockContext();
  const intervals = [];
  let rafCalled = false;
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => {
    rafCalled = true;
    return 1;
  };
  const live = createEngine(ctx, {
    autoSchedule: true,
    setInterval(fn, ms) {
      intervals.push({ fn, ms });
      return 7;
    },
    clearInterval() {
      intervals.length = 0;
    },
  });
  assert.deepEqual(intervals.map((entry) => entry.ms), [25]);
  assert.equal(rafCalled, false);
  live.stop();
  globalThis.requestAnimationFrame = previous;

  const offline = mockContext();
  const engine = createEngine(offline, { autoSchedule: false });
  const stepped = [...engine.graph.crusher.curve];
  const uniqueRuns = stepped.reduce((runs, value, index) => (index > 0 && value === stepped[index - 1] ? runs : runs + 1), 0);
  assert.ok(uniqueRuns < stepped.length / 2);

  engine.setCue("lobby", 0.4);
  engine.scheduleUntil(2);
  assert.equal(offline.nodes.filter((node) => node.kind === "osc" && node.started != null).length, 0);

  engine.setMuted(false);
  engine.setVolume(0.8);
  engine.scheduleUntil(1.2);
  const started = offline.nodes.filter((node) => node.kind === "osc" && node.started != null);
  assert.ok(started.length > 4);
  assert.ok(started.every((node) => node.started < 1.2));
  assert.ok(offline.nodes.some((node) => node.kind === "buffer" && node.started != null));

  engine.triggerImpairment("tapeStop", 0.3);
  assert.ok(engine.graph.lag.delayTime.events.some((event) => event.op === "linear" && event.v > 0.2));

  const oscsBefore = offline.nodes.filter((node) => node.kind === "osc").length;
  assert.equal(engine.triggerImpairment("pitchWobble", 1.4), true);
  assert.ok(offline.nodes.filter((node) => node.kind === "osc").length > oscsBefore);
  assert.ok(offline.nodes.some((node) => node.kind === "gain" && node.connections.includes(engine.graph.lag.delayTime)));

  engine.triggerImpairment("stutter", 2.6);
  assert.ok(engine.graph.stutter.gain.events.some((event) => event.v < 0.01));

  engine.triggerImpairment("muffleBurst", 4);
  const freqs = engine.graph.tone.frequency.events;
  assert.ok(freqs.some((event) => event.op === "linear" && event.v < 500));
  assert.ok(freqs.some((event) => event.op === "linear" && event.v > 5000));

  engine.triggerImpairment("bitcrush", 5.4);
  assert.ok(engine.graph.wet.gain.events.some((event) => event.op === "linear" && event.v > 0.5));
  assert.ok(engine.graph.dry.gain.events.some((event) => event.op === "linear" && event.v < 0.3));

  offline.currentTime = 8;
  assert.equal(engine.triggerImpairment("latency"), false);
  assert.equal(engine.triggerImpairment("tapeStop"), true);
  assert.equal(engine.triggerImpairment("bitcrush"), true);
  const crushTimes = engine.graph.wet.gain.events.filter((event) => event.op === "linear" && event.v > 0.5).map((event) => event.t);
  assert.ok(crushTimes.at(-1) > 8);

  const round = mockContext();
  const roundEngine = createEngine(round, { autoSchedule: false });
  roundEngine.setMuted(false);
  roundEngine.setCue("round", 0.45);
  roundEngine.scheduleUntil(2);
  const quietLead = round.nodes.filter((node) => node.kind === "osc" && node.type === "square" && node.frequency.value > 300);
  assert.equal(quietLead.length, 0);
  roundEngine.setIntensity(0.96);
  roundEngine.scheduleUntil(4);
  const busyLead = round.nodes.filter((node) => node.kind === "osc" && node.type === "square" && node.frequency.value > 300);
  assert.ok(busyLead.length > 0);

  const sting = mockContext();
  const stingEngine = createEngine(sting, { autoSchedule: false });
  stingEngine.setMuted(false);
  stingEngine.setCue("sting", 1);
  stingEngine.scheduleUntil(20);
  const stingStarts = sting.nodes.filter((node) => node.kind === "osc" && node.started != null).map((node) => node.started);
  const maxStart = Math.max(...stingStarts);
  assert.ok(maxStart < 6);
  const count = stingStarts.length;
  stingEngine.setCue("sting", 1);
  stingEngine.scheduleUntil(20);
  assert.equal(sting.nodes.filter((node) => node.kind === "osc" && node.started != null).length, count);
  stingEngine.setCue("lobby", 0.4);
  stingEngine.scheduleUntil(1);
  stingEngine.setCue("sting", 1);
  stingEngine.scheduleUntil(8);
  assert.ok(sting.nodes.filter((node) => node.kind === "osc" && node.started != null).length > count);

  engine.triggerSfx("pickup");
  engine.triggerSfx("hit");
  engine.triggerSfx("crash");
  engine.setMuted(true);
  assert.equal(engine.triggerSfx("pickup"), false);
});
