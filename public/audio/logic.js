/**
 * Soundtrack decisions that do not touch the Web Audio graph.
 * The browser engine and the node tests both import this module.
 *
 * Lobby is a chill D-minor loop at 95 BPM.
 * The round is a driving A-minor / Andalusian loop at 122 BPM that
 * opens up as the field thins. The sting is a two-bar major resolution.
 */

export const CUES = Object.freeze({
  lobby: Object.freeze({ id: "lobby", bpm: 95, steps: 64, once: false }),
  round: Object.freeze({ id: "round", bpm: 122, steps: 64, once: false }),
  sting: Object.freeze({ id: "sting", bpm: 122, steps: 32, once: true }),
});

export const ROUND_BPM_MIN = 118;
export const ROUND_BPM_MAX = 125;

/** Round layer thresholds. Higher intensity adds notes; it never removes the bed. */
export const ROUND_EIGHTH_INTENSITY = 0.5;
export const ROUND_LEAD_INTENSITY = 0.62;
export const ROUND_LEAD_BUSY_INTENSITY = 0.82;
export const ROUND_SIXTEENTH_INTENSITY = 0.78;
export const ROUND_OCTAVE_INTENSITY = 0.9;
export const ROUND_GHOST_INTENSITY = 0.84;
export const ROUND_OPEN_HAT_INTENSITY = 0.6;

export const IMPAIRMENT_EFFECTS = Object.freeze({
  latency: "tapeStop",
  jitter: "pitchWobble",
  loss: "stutter",
  bloat: "muffleBurst",
  ddos: "bitcrush",
});

export const EFFECT_WINDOWS_MS = Object.freeze({
  tapeStop: 800,
  pitchWobble: 1100,
  stutter: 780,
  muffleBurst: 1200,
  bitcrush: 900,
});

const EFFECT_PRIORITY = ["bitcrush", "muffleBurst", "tapeStop", "stutter", "pitchWobble"];

export const ROLES = Object.freeze({
  screen: Object.freeze({
    defaultMuted: false,
    defaultVolume: 0.85,
    storageKey: "round-trip-screen-audio",
  }),
  play: Object.freeze({
    defaultMuted: true,
    defaultVolume: 0.7,
    storageKey: "round-trip-play-audio",
  }),
  host: Object.freeze({
    defaultMuted: true,
    defaultVolume: 0.75,
    storageKey: "round-trip-host-audio",
  }),
});

const LOBBY_PAD = [
  [50, 53, 57],
  [48, 52, 55],
  [46, 50, 53],
  [48, 52, 55],
];

const LOBBY_BASS = [
  38, null, null, null, null, null, 45, null, 41, null, null, null, null, null, 43, null,
  36, null, null, null, 43, null, null, null, 40, null, null, null, 36, null, null, null,
  34, null, null, null, null, null, 41, null, 38, null, null, null, 34, null, null, null,
  36, null, null, null, 43, null, null, null, 48, null, null, null, 43, null, null, null,
];

const LOBBY_CHIME = {
  18: 74,
  20: 72,
  22: 69,
  26: 72,
  28: 74,
  30: 77,
  50: 77,
  52: 74,
  54: 72,
  58: 69,
  60: 74,
  62: 81,
};

const ROUND_BASS_CYCLE = [
  [45, 48, 52, 48],
  [43, 47, 50, 47],
  [41, 45, 48, 45],
  [40, 44, 47, 44],
];

const ROUND_PAD = [
  [57, 60, 64],
  [55, 59, 62],
  [53, 57, 60],
  [52, 56, 59],
];

const ROUND_LEAD = [
  null, null, 69, null, null, 72, null, 76, null, null, 74, null, 72, null, null, null,
  null, 74, null, null, 72, null, 67, null, null, 69, null, null, 72, null, 74, null,
  77, null, null, 74, null, 72, null, null, 69, null, 72, null, null, 76, null, null,
  null, null, 76, null, 79, null, null, 76, null, 74, null, 71, null, null, 68, null,
];

const STING_PAD_MINOR = [57, 60, 64];
const STING_PAD_MAJOR = [57, 61, 64];

export function midiToHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function fieldSize(state) {
  const players = state?.players || [];
  const started = players.filter((player) => player.inRound && !player.waiting).length;
  if (started > 0) return started;
  if (state?.alive) return state.alive;
  return 1;
}

/**
 * 0.42 while the whole field is alive, 1 when a single curve is left
 * in a multi-player round. A solo test round sits in the middle.
 */
export function roundIntensity(alive, field) {
  const total = Math.max(1, field || alive || 1);
  const left = Math.max(0, alive ?? total);
  if (total <= 1) return 0.72;
  if (left <= 1) return 1;
  const remaining = left / total;
  return clamp(0.42 + (1 - remaining) * 0.7, 0.42, 1);
}

export function selectCue(state) {
  const phase = state?.phase || "lobby";
  if (phase === "ended") return { id: "sting", intensity: 1 };
  if (phase === "playing" || phase === "countdown" || phase === "arming") {
    const field = fieldSize(state);
    const alive = state?.alive ?? field;
    const intensity = roundIntensity(alive, field);
    if (phase !== "playing") return { id: "round", intensity: Math.min(intensity, 0.48) };
    return { id: "round", intensity };
  }
  return { id: "lobby", intensity: 0.4 };
}

export function eventsAt(cueId, step, intensity) {
  const level = clamp(intensity ?? 0.4, 0, 1);
  if (cueId === "lobby") return lobbyEvents(step);
  if (cueId === "round") return roundEvents(step, level);
  if (cueId === "sting") return stingEvents(step);
  return [];
}

function lobbyEvents(step) {
  const index = step % 64;
  const beat = index % 16;
  const bar = Math.floor(index / 16);
  const events = [];
  if (beat === 0 || beat === 8) events.push({ voice: "kick", gain: beat === 0 ? 0.85 : 0.7 });
  if (beat === 4 || beat === 12) events.push({ voice: "snare", gain: 0.72 });
  if (beat === 2 || beat === 6 || beat === 10 || beat === 14) events.push({ voice: "bell", gain: 0.55 });
  if (LOBBY_BASS[index] != null) {
    events.push({ voice: "bass", midi: LOBBY_BASS[index], beats: 0.7, gain: 0.85 });
  }
  if (beat === 0) events.push({ voice: "pad", midis: LOBBY_PAD[bar], beats: 3.85, gain: 0.9 });
  if (LOBBY_CHIME[index] != null) {
    events.push({ voice: "chime", midi: LOBBY_CHIME[index], beats: 0.45, gain: 0.8 });
  }
  return events;
}

function roundEvents(step, intensity) {
  const index = step % 64;
  const beat = index % 16;
  const bar = Math.floor(index / 16);
  const events = [];
  if (beat % 4 === 0) events.push({ voice: "kick", gain: 1 });
  if (beat === 4 || beat === 12) events.push({ voice: "snare", gain: 0.95 });
  else if (intensity >= ROUND_GHOST_INTENSITY && (beat === 7 || beat === 15)) {
    events.push({ voice: "snare", gain: 0.28 });
  }
  if (intensity >= 0.35 && beat % 2 === 1) events.push({ voice: "hat", gain: 0.45 });
  if (intensity >= ROUND_OPEN_HAT_INTENSITY && beat === 10) events.push({ voice: "openhat", gain: 0.55 });

  const tone = ROUND_BASS_CYCLE[bar][beat % 4];
  let playBass = beat % 4 === 0;
  if (!playBass && beat % 2 === 0 && intensity >= ROUND_EIGHTH_INTENSITY) playBass = true;
  if (!playBass && beat % 2 === 1 && intensity >= ROUND_SIXTEENTH_INTENSITY) playBass = true;
  if (playBass) {
    const midi = intensity >= ROUND_OCTAVE_INTENSITY && beat % 8 === 6 ? tone + 12 : tone;
    const beats = intensity >= ROUND_SIXTEENTH_INTENSITY ? 0.22 : 0.4;
    events.push({ voice: "bass", midi, beats, gain: 0.9 });
  }

  if (beat === 0) events.push({ voice: "pad", midis: ROUND_PAD[bar], beats: 3.7, gain: 0.55 + intensity * 0.25 });

  const lead = ROUND_LEAD[index];
  if (lead != null && intensity >= ROUND_LEAD_INTENSITY) {
    const busy = intensity >= ROUND_LEAD_BUSY_INTENSITY || index % 2 === 0;
    if (busy) events.push({ voice: "lead", midi: lead, beats: 0.45, gain: 0.55 + (intensity - 0.6) });
  }
  return events;
}

function stingEvents(step) {
  const events = [];
  if (step === 0 || step === 8 || step === 16) events.push({ voice: "kick", gain: step === 16 ? 1 : 0.8 });
  if (step === 12 || step === 14 || step === 15 || step === 16 || step === 24) {
    events.push({ voice: "snare", gain: step === 16 ? 1 : 0.4 + (step - 12) * 0.12 });
  }
  if (step === 16 || step === 20 || step === 24 || step === 28) events.push({ voice: "bell", gain: 0.9 });
  if (step === 16) events.push({ voice: "cymbal", gain: 0.8 });
  const lead = { 0: 76, 4: 79, 8: 81, 12: 84, 16: 88, 20: 84, 24: 81 };
  if (lead[step] != null) {
    events.push({ voice: "chime", midi: lead[step], beats: step === 16 ? 1.6 : 0.4, gain: 1 });
  }
  if (step === 16) {
    events.push({ voice: "chime", midi: 81, beats: 1.8, gain: 0.7 });
    events.push({ voice: "lead", midi: 64, beats: 1.5, gain: 0.45 });
  }
  if (step === 0) events.push({ voice: "pad", midis: STING_PAD_MINOR, beats: 2, gain: 0.7 });
  if (step === 16) {
    events.push({ voice: "pad", midis: STING_PAD_MAJOR, beats: 3.2, gain: 1 });
    events.push({ voice: "bass", midi: 33, beats: 2, gain: 1 });
  }
  return events;
}

export function impairmentKeysFromPlayers(players) {
  const keys = [];
  for (const player of players || []) {
    for (const effect of player.effects || []) {
      const id = typeof effect === "string" ? effect : effect.id;
      if (!IMPAIRMENT_EFFECTS[id]) continue;
      keys.push(`${player.id}:${id}`);
    }
  }
  return keys;
}

export function impairmentKeysFromHud(effects) {
  const keys = [];
  for (const effect of effects || []) {
    const id = typeof effect === "string" ? effect : effect.id;
    if (!IMPAIRMENT_EFFECTS[id]) continue;
    keys.push(`me:${id}`);
  }
  return keys;
}

/**
 * Effects that just appeared. One musical degradation per effect type,
 * capped at two so a DDoS (every other curve at once) is a single bitcrush.
 */
export function newImpairmentEffects(prevKeys, nextKeys) {
  const prev = new Set(prevKeys || []);
  const seen = new Set();
  const effects = [];
  for (const key of nextKeys || []) {
    if (prev.has(key)) continue;
    const id = key.slice(key.indexOf(":") + 1);
    const mapped = IMPAIRMENT_EFFECTS[id];
    if (!mapped || seen.has(mapped)) continue;
    seen.add(mapped);
    effects.push(mapped);
  }
  effects.sort((a, b) => EFFECT_PRIORITY.indexOf(a) - EFFECT_PRIORITY.indexOf(b));
  return effects.slice(0, 2);
}

export function playerSfx({ events, name, prevEffects, effects }) {
  const out = [];
  const push = (id) => {
    if (!out.includes(id)) out.push(id);
  };
  if (name) {
    for (const text of events || []) {
      if (typeof text !== "string") continue;
      if (isOwnCrash(text, name)) push("crash");
      if (isOwnPickup(text, name)) push(text.includes("Bandwidth") ? "jackpot" : "pickup");
      if (isOwnHit(text, name)) push("hit");
    }
  }
  const prev = new Set(prevEffects || []);
  for (const effect of effects || []) {
    const id = typeof effect === "string" ? effect : effect.id;
    if (!id || prev.has(id)) continue;
    if (id === "latency" || id === "jitter" || id === "loss" || id === "overclock" || id === "drift" || id === "bloat" || id === "ddos") {
      push("hit");
    }
  }
  return out;
}

function restAfterName(text, name) {
  const prefix = `${name} `;
  if (!text.startsWith(prefix)) return null;
  return text.slice(prefix.length);
}

export function isOwnCrash(text, name) {
  const rest = restAfterName(text, name);
  if (rest == null) return false;
  return (
    rest.startsWith("hit the wall") ||
    rest.startsWith("dropped offline") ||
    rest.startsWith("crashed into") ||
    rest.startsWith("crossed their own trail")
  );
}

export function isOwnPickup(text, name) {
  const rest = restAfterName(text, name);
  return rest != null && rest.startsWith("took ");
}

export function isOwnHit(text, name) {
  const rest = restAfterName(text, name);
  if (rest != null && rest.startsWith("is hit by ")) return true;
  return text.endsWith(` on ${name}`) && text.includes(" landed ");
}

export function normalizeSettings(raw, role) {
  const defaults = ROLES[role] || ROLES.play;
  const muted = typeof raw?.muted === "boolean" ? raw.muted : defaults.defaultMuted;
  let volume = Number(raw?.volume);
  if (!Number.isFinite(volume)) volume = defaults.defaultVolume;
  volume = clamp(volume, 0, 1);
  return { muted, volume };
}

export function loadSettings(storage, role) {
  const key = (ROLES[role] || ROLES.play).storageKey;
  try {
    const raw = JSON.parse(storage.getItem(key) || "null");
    return normalizeSettings(raw, role);
  } catch {
    return normalizeSettings(null, role);
  }
}

export function saveSettings(storage, role, settings) {
  const key = (ROLES[role] || ROLES.play).storageKey;
  const next = normalizeSettings(settings, role);
  storage.setItem(key, JSON.stringify(next));
  return next;
}
