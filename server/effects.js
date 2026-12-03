import {
  BLOAT_HOLD_MS,
  DDOS_LATENCY_MS,
  DDOS_LOSS,
  DDOS_SPEED,
  DDOS_TURN,
  DRIFT_MUL,
  EFFECTS,
  JITTER_MAX_MS,
  LATENCY_CAP_MS,
  LATENCY_MS,
  LOSS_CAP,
  LOSS_P,
  OVERCLOCK_MUL,
  QOS_MUL,
  ROUTE_MUL,
  SPEED_MAX,
  SPEED_MIN,
  TURN_MAX,
  TURN_MIN,
} from "../shared/constants.js";

export function liveEffects(player, now) {
  return player.effects.filter((e) => e.until > now);
}

export function pruneEffects(player, now) {
  player.effects = player.effects.filter((e) => e.until > now);
}

export function hasEffect(player, now, id) {
  return player.effects.some((e) => e.id === id && e.until > now);
}

export function addedLatency(player, now) {
  let ms = 0;
  for (const e of liveEffects(player, now)) {
    if (e.id === "latency") ms += LATENCY_MS;
    if (e.id === "ddos") ms += DDOS_LATENCY_MS;
  }
  return Math.min(LATENCY_CAP_MS, ms);
}

export function jitterMax(player, now) {
  return hasEffect(player, now, "jitter") ? JITTER_MAX_MS : 0;
}

export function lossProb(player, now) {
  let keep = 1;
  for (const e of liveEffects(player, now)) {
    if (e.id === "loss") keep *= 1 - LOSS_P;
    if (e.id === "ddos") keep *= 1 - DDOS_LOSS;
  }
  return Math.min(LOSS_CAP, 1 - keep);
}

export function speedMul(player, now) {
  let m = 1;
  for (const e of liveEffects(player, now)) {
    if (e.id === "qos") m *= QOS_MUL;
    if (e.id === "overclock") m *= OVERCLOCK_MUL;
    if (e.id === "ddos") m *= DDOS_SPEED;
  }
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, m));
}

export function turnMul(player, now) {
  let m = 1;
  for (const e of liveEffects(player, now)) {
    if (e.id === "route") m *= ROUTE_MUL;
    if (e.id === "drift") m *= DRIFT_MUL;
    if (e.id === "ddos") m *= DDOS_TURN;
  }
  return Math.min(TURN_MAX, Math.max(TURN_MIN, m));
}

export function hasGhost(player, now) {
  return hasEffect(player, now, "ghost");
}

export function hasFirewall(player, now) {
  return hasEffect(player, now, "firewall");
}

export function hasBloat(player, now) {
  return hasEffect(player, now, "bloat");
}

export function hasEdge(player, now) {
  return hasEffect(player, now, "edge");
}

export function hasJitter(player, now) {
  return hasEffect(player, now, "jitter");
}

function pushSample(list, value, cap = 24) {
  list.push(value);
  if (list.length > cap) list.shift();
}

export function notePacket(player, dropped) {
  player.recentDrops.push(dropped ? 1 : 0);
  if (player.recentDrops.length > 30) player.recentDrops.shift();
}

export function measuredJitter(player) {
  const samples = player.delaySamples;
  if (!samples || samples.length < 4) return 0;
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length;
  return Math.sqrt(variance);
}

export function displayJitter(player, now) {
  const configured = jitterMax(player, now) * 0.5;
  return Math.round(Math.max(measuredJitter(player), configured));
}

export function bloatHoldMs(player) {
  return player.bloatHoldMs || 0;
}

export function qualityAttenuation(player, now) {
  const latency = (hasBloat(player, now) ? 0 : addedLatency(player, now)) + bloatHoldMs(player);
  const transit = (player.rttMs || 0) / 2;
  const jitter = displayJitter(player, now);
  const loss = lossProb(player, now);
  return Math.round(transit + latency + 1.5 * jitter + 250 * loss);
}

export function effectChips(player, now) {
  const chips = [];
  for (const e of liveEffects(player, now)) {
    chips.push({
      id: e.id,
      ms: Math.max(0, Math.round(e.until - now)),
      from: e.sourceName || null,
    });
  }
  if (player.shield) chips.push({ id: "fec", ms: null, from: player.shieldFrom || null });
  return chips;
}

export function hudStats(player, now) {
  const bloated = hasBloat(player, now);
  return {
    addedDelayMs: bloated ? 0 : addedLatency(player, now),
    bloatHoldMs: bloatHoldMs(player),
    jitterMs: displayJitter(player, now),
    loss: lossProb(player, now),
    inputToMoveMs: Math.round(player.lastInputToMoveMs || 0),
    appliedSeq: player.appliedSeq || 0,
    deltaQ: qualityAttenuation(player, now),
    effects: effectChips(player, now),
    shield: !!player.shield,
    rttMs: player.rttMs ?? null,
  };
}

export function rememberDelay(player, ms) {
  player.lastInputToMoveMs = Math.max(0, ms);
  pushSample(player.delaySamples, player.lastInputToMoveMs);
}

export function durations() {
  return EFFECTS;
}

export { BLOAT_HOLD_MS };
