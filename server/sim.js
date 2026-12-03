import {
  ARENA,
  BASE_SPEED,
  BASE_TURN,
  BLOAT_HOLD_MS,
  BLOAT_MAX_RAD,
  EFFECTS,
  EFFECT_IDS,
  HEAD_RADIUS,
  HOLE_TICKS,
  KILL_POINTS,
  MAX_PICKUPS,
  NECK_TICKS,
  PICKUP_EVERY_MS,
  PICKUP_POINTS,
  PICKUP_RADIUS,
  PLAYER_COLORS,
  PREDICT_MS,
  READY_SECONDS,
  RECONNECT_GRACE_MS,
  SLOT_HOLD_MS,
  SPAWN_GRACE_TICKS,
  SPAWN_SAFE_SECONDS,
  SURVIVAL_PER_SEC,
  TELEPORT_DIST,
  TICK_HZ,
  TRAIL_GROWTH_PER_SEC,
  TRAIL_MAX_LEN,
  TRAIL_PICKUP_BONUS,
  TRAIL_RADIUS,
  TRAIL_START_LEN,
  TRIM_KEEP,
  WIN_BONUS,
  nowFromTick,
} from "../shared/constants.js";
import {
  addedLatency,
  effectChips,
  hasBloat,
  hasEdge,
  hasFirewall,
  hasGhost,
  hasJitter,
  jitterMax,
  lossProb,
  notePacket,
  pruneEffects,
  qualityAttenuation,
  rememberDelay,
  speedMul,
  turnMul,
} from "./effects.js";
import { mulberry32 } from "./rng.js";

const CELL = 24;
const HIT_R = HEAD_RADIUS + TRAIL_RADIUS - 1.5;

export function createGame(options = {}) {
  const seed = options.seed ?? 1;
  return {
    seed,
    rng: mulberry32(seed),
    gaps: options.gaps !== false,
    pickupsOn: options.pickups !== false,
    roundLimitMs: options.roundLimitMs ?? 90000,
    countdownTicks: options.countdownTicks ?? 3 * TICK_HZ,
    readyTicks: options.readyTicks ?? READY_SECONDS * TICK_HZ,
    endTicks: options.endTicks ?? 6 * TICK_HZ,
    phase: "lobby",
    tick: 0,
    nowMs: 0,
    round: 0,
    roundStartMs: 0,
    countdownLeft: 0,
    readyLeft: 0,
    readyById: null,
    readyByName: null,
    endLeft: 0,
    announceTicks: 0,
    starters: 0,
    winnerId: null,
    endReason: null,
    committed: false,
    roundLocked: true,
    pendingCommit: null,
    players: [],
    pickups: [],
    nextPickupAt: 0,
    nextPickupId: 1,
    nextPlayerId: 1,
    trail: [],
    grid: new Map(),
    events: [],
    epoch: 1,
  };
}

export function addPlayer(game, { id, token, name }) {
  const colorIndex = firstFreeColor(game);
  const waiting = game.phase === "playing" || game.phase === "countdown";
  const player = {
    id: id || `p${game.nextPlayerId++}`,
    token,
    name,
    colorIndex,
    color: PLAYER_COLORS[colorIndex],
    connected: true,
    disconnectedAt: null,
    waiting,
    alive: false,
    inRound: false,
    x: ARENA.w / 2,
    y: ARENA.h / 2,
    angle: 0,
    steer: 0,
    lastSteer: 0,
    queue: [],
    effects: [],
    shield: false,
    shieldFrom: null,
    iframes: 0,
    spawnGrace: 0,
    drawing: false,
    armed: false,
    breakNext: true,
    gapCd: 90,
    holeTicks: 0,
    roundScore: 0,
    roundKills: 0,
    livedTicks: 0,
    render: [],
    ink: [],
    inkLen: 0,
    trailBudget: TRAIL_START_LEN,
    pointN: 0,
    delaySamples: [],
    recentDrops: [],
    lastInputToMoveMs: 0,
    appliedSeq: 0,
    bloatHoldMs: 0,
    rttMs: null,
    wobble: game.rng() * Math.PI * 2,
    deathX: null,
    deathY: null,
  };
  game.players.push(player);
  return player;
}

function firstFreeColor(game) {
  const used = new Set(game.players.map((p) => p.colorIndex));
  for (let i = 0; i < PLAYER_COLORS.length; i++) {
    if (!used.has(i)) return i;
  }
  return game.players.length % PLAYER_COLORS.length;
}

export function disconnectPlayer(game, player) {
  if (!player.connected) return;
  player.connected = false;
  player.disconnectedAt = game.nowMs;
}

export function reconnectPlayer(player) {
  player.connected = true;
  player.disconnectedAt = null;
}

function present(player, game) {
  if (player.connected) return true;
  if (player.disconnectedAt == null) return false;
  return game.nowMs - player.disconnectedAt < RECONNECT_GRACE_MS;
}

export function startRound(game) {
  if (game.phase === "playing" || game.phase === "countdown") return false;
  const roster = game.players.filter((p) => p.connected);
  if (!roster.length) return false;

  game.committed = false;
  game.roundLocked = false;
  game.pendingCommit = null;
  game.winnerId = null;
  game.endReason = null;
  game.announceTicks = 0;
  game.round += 1;
  game.pickups = [];
  game.trail.length = 0;
  game.grid.clear();
  game.epoch += 1;
  game.events.length = 0;

  const spots = spawnSpots(game, roster.length);
  const rosterIds = new Set(roster.map((p) => p.id));
  roster.forEach((p, i) => {
    resetBody(p, spots[i]);
    p.waiting = false;
    p.alive = true;
    p.inRound = true;
    p.spawnGrace = SPAWN_GRACE_TICKS;
    p.gapCd = 24 + Math.floor(game.rng() * 40);
  });
  for (const p of game.players) {
    if (rosterIds.has(p.id)) continue;
    p.alive = false;
    p.waiting = true;
    p.inRound = false;
    p.render = [];
    p.ink = [];
    p.inkLen = 0;
    p.effects = [];
    p.shield = false;
    p.queue = [];
  }
  game.starters = roster.length;
  game.phase = "countdown";
  game.countdownLeft = game.countdownTicks;
  game.roundStartMs = 0;
  game.nextPickupAt = 0;
  pushEvent(game, { type: "countdown", round: game.round });
  return true;
}

function resetBody(player, spot) {
  player.x = spot.x;
  player.y = spot.y;
  player.angle = spot.angle;
  player.steer = 0;
  player.lastSteer = 0;
  player.queue = [];
  player.effects = [];
  player.shield = false;
  player.shieldFrom = null;
  player.iframes = 0;
  player.drawing = false;
  player.armed = false;
  player.breakNext = true;
  player.holeTicks = 0;
  player.roundScore = 0;
  player.roundKills = 0;
  player.livedTicks = 0;
  player.render = [];
  player.ink = [];
  player.inkLen = 0;
  player.trailBudget = TRAIL_START_LEN;
  player.deathX = null;
  player.deathY = null;
  player.bloatHoldMs = 0;
  player.lastInputToMoveMs = 0;
  player.appliedSeq = 0;
  player.delaySamples = [];
  player.recentDrops = [];
}

/**
 * Two columns, headings pointing out the long way (left column faces west,
 * right column faces east). Straight lines therefore leave the arena through
 * open side-wall distance and never cross the other column. A seeded vertical
 * shift keeps rounds from looking identical without closing the gaps.
 */
function spawnSpots(game, n) {
  const travel = BASE_SPEED * SPAWN_SAFE_SECONDS;
  const inset = travel + HEAD_RADIUS + 28;
  const leftX = inset;
  const rightX = ARENA.w - inset;
  const yMargin = 120;
  const spin = game.rng();
  const flip = spin >= 0.5;
  const heavy = Math.ceil(n / 2);
  const light = n - heavy;
  const leftCount = flip ? light : heavy;
  const rightCount = n - leftCount;
  return [
    ...spawnColumn(leftCount, leftX, Math.PI, yMargin, spin),
    ...spawnColumn(rightCount, rightX, 0, yMargin, spin),
  ];
}

function spawnColumn(count, x, angle, yMargin, spin) {
  if (count <= 0) return [];
  const usable = ARENA.h - yMargin * 2;
  const shift = (spin - 0.5) * 24;
  if (count === 1) {
    return [{ x, y: clamp(ARENA.h / 2 + shift, yMargin, ARENA.h - yMargin), angle }];
  }
  const step = usable / (count - 1);
  const spots = [];
  for (let i = 0; i < count; i++) {
    spots.push({
      x,
      y: clamp(yMargin + step * i + shift, HEAD_RADIUS + 48, ARENA.h - HEAD_RADIUS - 48),
      angle,
    });
  }
  return spots;
}

export function enqueueInput(game, player, input) {
  const steer = clampSteer(input.steer);
  const loss = lossProb(player, game.nowMs);
  if (loss > 0 && (loss >= 1 || game.rng() < loss)) {
    notePacket(player, true);
    return { dropped: true };
  }
  notePacket(player, false);
  const bloated = hasBloat(player, game.nowMs);
  const jitter = jitterMax(player, game.nowMs);
  const delay = bloated ? 0 : addedLatency(player, game.nowMs) + (jitter ? game.rng() * jitter : 0);
  player.queue.push({
    seq: input.seq,
    steer,
    recvMs: input.recvMs,
    readyMs: bloated ? Infinity : input.recvMs + delay,
    held: bloated,
  });
  if (player.queue.length > 80) player.queue.splice(0, player.queue.length - 80);
  return { dropped: false };
}

function clampSteer(value) {
  const n = Number(value);
  if (n <= -0.5) return -1;
  if (n >= 0.5) return 1;
  return 0;
}

export function step(game) {
  game.tick += 1;
  game.nowMs = nowFromTick(game.tick);

  if (game.phase === "lobby") {
    evictIdle(game);
    return;
  }

  if (game.phase === "arming") {
    evictIdle(game);
    if (!game.players.some((p) => p.connected)) {
      game.readyLeft = 0;
      game.readyById = null;
      game.readyByName = null;
      enterLobby(game);
      return;
    }
    game.readyLeft -= 1;
    if (game.readyLeft <= 0) {
      if (!startRound(game)) enterLobby(game);
    }
    return;
  }

  if (game.phase === "countdown") {
    game.countdownLeft -= 1;
    if (game.countdownLeft <= 0) {
      game.phase = "playing";
      game.roundStartMs = game.nowMs;
      game.announceTicks = Math.round(TICK_HZ * 0.7);
      game.nextPickupAt = game.nowMs + 800;
      pushEvent(game, { type: "go", round: game.round });
    }
    return;
  }

  if (game.phase === "ended") {
    if (game.announceTicks > 0) game.announceTicks -= 1;
    game.endLeft -= 1;
    if (game.endLeft <= 0) enterLobby(game);
    return;
  }

  if (game.announceTicks > 0) game.announceTicks -= 1;
  if (game.pickupsOn) maybeSpawnPickups(game);

  for (const player of game.players) {
    if (!player.alive || player.waiting) continue;
    pruneEffects(player, game.nowMs);

    if (!player.connected && game.nowMs - player.disconnectedAt >= RECONNECT_GRACE_MS) {
      eliminate(game, player, "disconnect", null);
      continue;
    }

    if (player.spawnGrace > 0) player.spawnGrace -= 1;
    if (player.iframes > 0) player.iframes -= 1;

    const steer = resolveSteer(game, player);
    movePlayer(game, player, steer);

    if (player.spawnGrace > 18) {
      player.breakNext = true;
      player.drawing = false;
      player.armed = false;
    } else {
      if (!player.armed) {
        player.armed = true;
        player.drawing = true;
        player.breakNext = true;
      }
      updateGap(game, player);
      if (player.drawing) addPoint(game, player);
      else player.breakNext = true;
    }

    if (player.spawnGrace <= 0 && player.iframes <= 0) {
      if (outOfBounds(player)) {
        if (player.shield) recover(game, player);
        else {
          eliminate(game, player, "wall", null);
          continue;
        }
      } else if (!hasGhost(player, game.nowMs)) {
        const hit = trailHit(game, player);
        if (hit) {
          if (player.shield) recover(game, player);
          else {
            eliminate(game, player, "trail", hit.ownerId);
            continue;
          }
        }
      }
    }

    if (!player.alive) continue;
    collectPickups(game, player);
    if (!player.alive) continue;
    player.roundScore += SURVIVAL_PER_SEC / TICK_HZ;
    player.livedTicks += 1;
    player.trailBudget = Math.min(
      TRAIL_MAX_LEN,
      player.trailBudget + TRAIL_GROWTH_PER_SEC / TICK_HZ,
    );
  }

  if (game.trailDirty) {
    game.trail = game.trail.filter((pt) => pt.on);
    game.trailDirty = false;
  }

  if (game.phase !== "playing") return;

  const contenders = game.players.filter((p) => p.alive && !p.waiting && present(p, game));
  if (game.starters >= 2 && contenders.length <= 1) {
    endRound(game, "last", contenders[0] || null);
    return;
  }
  if (game.nowMs - game.roundStartMs >= game.roundLimitMs) {
    endRound(game, "time", leaderOf(contenders));
  }
}

function evictIdle(game) {
  game.players = game.players.filter(
    (p) => p.connected || game.nowMs - (p.disconnectedAt ?? game.nowMs) < SLOT_HOLD_MS,
  );
}

function resolveSteer(game, player) {
  const bloated = hasBloat(player, game.nowMs);
  if (!bloated && player.queue.some((q) => q.held)) {
    flushBloat(game, player);
    player.bloatHoldMs = 0;
    player.steer = applyTickLoss(game, player, 0);
    return player.steer;
  }

  if (bloated) {
    const held = player.queue.filter((q) => q.held);
    if (held.length) {
      const age = game.nowMs - held[0].recvMs;
      player.bloatHoldMs = Math.max(0, age);
      player.lastInputToMoveMs = player.bloatHoldMs;
      if (age >= BLOAT_HOLD_MS || held.length >= 12) flushBloat(game, player);
    } else {
      player.bloatHoldMs = 0;
    }
    player.steer = 0;
    return 0;
  }

  player.bloatHoldMs = 0;
  let chosen = null;
  for (const item of player.queue) {
    if (!item.held && item.readyMs <= game.nowMs) chosen = item;
  }
  if (chosen) {
    player.queue = player.queue.filter((item) => item.readyMs > game.nowMs);
    player.lastSteer = chosen.steer;
    player.appliedSeq = chosen.seq;
    rememberDelay(player, game.nowMs - chosen.recvMs);
  }
  player.steer = applyTickLoss(game, player, chosen ? chosen.steer : player.lastSteer);
  return player.steer;
}

function applyTickLoss(game, player, steer) {
  const loss = lossProb(player, game.nowMs);
  if (loss > 0 && (loss >= 1 || game.rng() < loss)) return 0;
  return steer;
}

function flushBloat(game, player) {
  const held = player.queue.filter((q) => q.held);
  player.queue = player.queue.filter((q) => !q.held);
  if (!held.length) return;
  const age = Math.max(0, game.nowMs - held[0].recvMs);
  const avg = held.reduce((sum, q) => sum + q.steer, 0) / held.length;
  const turn = BASE_TURN * turnMul(player, game.nowMs);
  let rad = avg * turn * (age / 1000);
  if (rad > BLOAT_MAX_RAD) rad = BLOAT_MAX_RAD;
  if (rad < -BLOAT_MAX_RAD) rad = -BLOAT_MAX_RAD;
  player.angle += rad;
  player.appliedSeq = held[held.length - 1].seq;
  player.lastSteer = Math.sign(avg) || 0;
  rememberDelay(player, age);
  player.bloatHoldMs = 0;
  pushEvent(game, { type: "burst", name: player.name });
}

function movePlayer(game, player, steer) {
  let dAngle = steer * BASE_TURN * turnMul(player, game.nowMs) * (1 / TICK_HZ);
  if (hasJitter(player, game.nowMs)) {
    dAngle += Math.sin(game.nowMs / 1000 * 8 + player.wobble) * 1.15 * (1 / TICK_HZ);
  }
  player.angle += dAngle;
  const speed = BASE_SPEED * speedMul(player, game.nowMs);
  player.x += Math.cos(player.angle) * speed * (1 / TICK_HZ);
  player.y += Math.sin(player.angle) * speed * (1 / TICK_HZ);
}

function updateGap(game, player) {
  if (player.holeTicks > 0) {
    player.holeTicks -= 1;
    player.drawing = false;
    player.breakNext = true;
    return;
  }
  if (!game.gaps) {
    player.drawing = true;
    return;
  }
  player.gapCd -= 1;
  if (player.gapCd > 0) return;
  if (player.drawing) {
    player.drawing = false;
    player.breakNext = true;
    player.gapCd = 6 + Math.floor(game.rng() * 6);
  } else {
    player.drawing = true;
    player.gapCd = 28 + Math.floor(game.rng() * 55);
  }
}

function addPoint(game, player) {
  const prev = player.ink[player.ink.length - 1];
  const brk = !prev || player.breakNext;
  player.pointN += 1;
  const pt = {
    x: player.x,
    y: player.y,
    ownerId: player.id,
    tick: game.tick,
    on: true,
    n: player.pointN,
    b: brk ? 1 : 0,
    seg: 0,
  };
  if (!brk && prev) {
    pt.seg = Math.hypot(pt.x - prev.x, pt.y - prev.y);
    player.inkLen += pt.seg;
  }
  game.trail.push(pt);
  const key = cellKey(pt.x, pt.y);
  let bucket = game.grid.get(key);
  if (!bucket) {
    bucket = [];
    game.grid.set(key, bucket);
  }
  bucket.push(pt);
  player.ink.push(pt);
  player.breakNext = false;
  trimInk(game, player);
  publishInk(player);
}

function publishInk(player) {
  player.render = player.ink.map((pt) => ({
    n: pt.n,
    x: pt.x,
    y: pt.y,
    b: pt.b ? 1 : 0,
  }));
}

function detachGrid(game, pt) {
  const key = cellKey(pt.x, pt.y);
  const bucket = game.grid.get(key);
  if (!bucket) return;
  const index = bucket.indexOf(pt);
  if (index >= 0) bucket.splice(index, 1);
  if (!bucket.length) game.grid.delete(key);
}

function expirePoint(game, pt) {
  pt.on = false;
  detachGrid(game, pt);
  game.trailDirty = true;
}

function trimInk(game, player) {
  const max = Math.min(TRAIL_MAX_LEN, player.trailBudget);
  while (player.ink.length > 1 && player.inkLen > max) {
    const removed = player.ink.shift();
    expirePoint(game, removed);
    const next = player.ink[0];
    if (next && next.seg > 0) {
      player.inkLen -= next.seg;
      next.seg = 0;
      next.b = 1;
    }
  }
  if (player.inkLen < 1e-6) player.inkLen = 0;
}

function recomputeInk(player) {
  const source = player.ink || [];
  const kept = [];
  let len = 0;
  let skipped = false;
  for (const pt of source) {
    if (!pt.on) {
      skipped = true;
      continue;
    }
    const prev = kept[kept.length - 1];
    if (!prev || pt.b || skipped) {
      pt.seg = 0;
      pt.b = 1;
    } else {
      pt.seg = Math.hypot(pt.x - prev.x, pt.y - prev.y);
      pt.b = 0;
      len += pt.seg;
    }
    skipped = false;
    kept.push(pt);
  }
  player.ink = kept;
  player.inkLen = len;
  publishInk(player);
}

function cellKey(x, y) {
  return (Math.floor(x / CELL) & 65535) | ((Math.floor(y / CELL) & 65535) << 16);
}

export function outOfBounds(player) {
  return outOfBoundsXY(player.x, player.y);
}

function outOfBoundsXY(x, y) {
  return x < HEAD_RADIUS || y < HEAD_RADIUS || x > ARENA.w - HEAD_RADIUS || y > ARENA.h - HEAD_RADIUS;
}

export function trailHit(game, player) {
  return hitAt(game, player, player.x, player.y);
}

function hitAt(game, player, x, y) {
  const cx = Math.floor(x / CELL);
  const cy = Math.floor(y / CELL);
  let best = null;
  let bestD = HIT_R * HIT_R;
  for (let ix = cx - 1; ix <= cx + 1; ix++) {
    for (let iy = cy - 1; iy <= cy + 1; iy++) {
      const bucket = game.grid.get((ix & 65535) | ((iy & 65535) << 16));
      if (!bucket) continue;
      for (const pt of bucket) {
        if (!pt.on) continue;
        if (pt.ownerId === player.id && game.tick - pt.tick < NECK_TICKS) continue;
        const dx = pt.x - x;
        const dy = pt.y - y;
        const d = dx * dx + dy * dy;
        if (d <= bestD) {
          bestD = d;
          best = pt;
        }
      }
    }
  }
  return best;
}

function eliminate(game, player, reason, ownerId) {
  if (!player.alive) return;
  player.alive = false;
  player.deathX = player.x;
  player.deathY = player.y;
  player.breakNext = true;
  player.queue = [];
  let killer = null;
  if (reason === "trail" && ownerId && ownerId !== player.id) {
    killer = game.players.find((p) => p.id === ownerId) || null;
    if (killer) {
      killer.roundKills += 1;
      killer.roundScore += KILL_POINTS;
    }
  }
  pushEvent(game, {
    type: "out",
    name: player.name,
    reason,
    killer: killer ? killer.name : null,
  });
}

function recover(game, player) {
  player.shield = false;
  player.shieldFrom = null;
  player.iframes = 18;
  player.breakNext = true;
  for (let dist = 36; dist <= 140; dist += 18) {
    const x = player.x - Math.cos(player.angle) * dist;
    const y = player.y - Math.sin(player.angle) * dist;
    if (!outOfBoundsXY(x, y) && !hitAt(game, player, x, y)) {
      player.x = x;
      player.y = y;
      break;
    }
  }
  carve(game, player.x, player.y, 42);
  pushEvent(game, { type: "fec", name: player.name });
}

function carve(game, x, y, radius) {
  const r2 = radius * radius;
  for (const pt of game.trail) {
    if (!pt.on) continue;
    const dx = pt.x - x;
    const dy = pt.y - y;
    if (dx * dx + dy * dy > r2) continue;
    pt.on = false;
    detachGrid(game, pt);
  }
  for (const player of game.players) recomputeInk(player);
  game.trail = game.trail.filter((pt) => pt.on);
  game.trailDirty = false;
  game.epoch += 1;
}

function collectPickups(game, player) {
  for (let i = game.pickups.length - 1; i >= 0; i--) {
    const pickup = game.pickups[i];
    const dx = pickup.x - player.x;
    const dy = pickup.y - player.y;
    if (dx * dx + dy * dy > (PICKUP_RADIUS + HEAD_RADIUS) ** 2) continue;
    game.pickups.splice(i, 1);
    const joke = !!EFFECTS[pickup.kind]?.joke;
    if (!joke) {
      player.roundScore += PICKUP_POINTS;
      player.trailBudget = Math.min(TRAIL_MAX_LEN, player.trailBudget + TRAIL_PICKUP_BONUS);
    }
    applyPickup(game, player, pickup.kind);
  }
}

export function applyPickup(game, player, kind) {
  if (kind === "ddos") {
    let hits = 0;
    for (const other of game.players) {
      if (other.id === player.id || !other.alive) continue;
      if (give(game, other, "ddos", player)) {
        hits += 1;
        pushEvent(game, { type: "attack", name: other.name, id: "ddos", src: player.name });
      }
    }
    pushEvent(game, { type: "ddos", name: player.name, hit: hits > 0 });
    return;
  }
  const spec = EFFECTS[kind];
  if (!spec) return;
  if (spec.attack) {
    const target = nearestEnemy(game, player);
    if (!target) {
      pushEvent(game, { type: "whiff", name: player.name, id: kind });
      return;
    }
    give(game, target, kind, player);
    return;
  }
  give(game, player, kind, player);
}

export function give(game, player, id, source) {
  const spec = EFFECTS[id];
  if (!spec) return false;
  const incoming = spec.attack && source && source.id !== player.id;
  if (incoming && hasFirewall(player, game.nowMs)) {
    pushEvent(game, { type: "blocked", name: player.name, id, src: source.name });
    return false;
  }
  if (id === "fec") {
    player.shield = true;
    player.shieldFrom = source?.name || player.name;
    pushEvent(game, { type: "buff", name: player.name, id, src: source?.name || null });
    return true;
  }
  if (id === "teleport") {
    teleport(game, player);
    pushEvent(game, { type: "buff", name: player.name, id, src: source?.name || null });
    return true;
  }
  if (id === "trim") shortenTrail(game, player);
  if (id === "hole") {
    player.drawing = false;
    player.breakNext = true;
    player.holeTicks = HOLE_TICKS;
  }
  const until = game.nowMs + spec.ms;
  const existing = player.effects.find((e) => e.id === id);
  if (existing) {
    existing.until = until;
    existing.sourceName = source?.name || null;
  } else {
    player.effects.push({ id, until, sourceName: source?.name || null });
  }
  if (spec.joke) {
    pushEvent(game, { type: "joke", name: player.name, id });
    return true;
  }
  if (id !== "ddos") {
    const type = spec.attack ? "attack" : "buff";
    pushEvent(game, {
      type,
      name: player.name,
      id,
      src: source && source.id !== player.id ? source.name : null,
    });
  }
  return true;
}

function shortenTrail(game, player) {
  const basis = player.inkLen > 1 ? player.inkLen : player.trailBudget;
  const target = Math.max(70, basis * TRIM_KEEP);
  player.trailBudget = Math.min(player.trailBudget, target);
  trimInk(game, player);
  publishInk(player);
  game.epoch += 1;
}

function nearestEnemy(game, player) {
  let best = null;
  let bestD = Infinity;
  for (const other of game.players) {
    if (other.id === player.id || !other.alive || other.waiting) continue;
    const d = (other.x - player.x) ** 2 + (other.y - player.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = other;
    }
  }
  return best;
}

function teleport(game, player) {
  const options = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, Math.PI];
  for (const delta of options) {
    const angle = player.angle + delta;
    const x = clamp(player.x + Math.cos(angle) * TELEPORT_DIST, 48, ARENA.w - 48);
    const y = clamp(player.y + Math.sin(angle) * TELEPORT_DIST, 48, ARENA.h - 48);
    if (outOfBoundsXY(x, y) || hitAt(game, player, x, y)) continue;
    if (Math.hypot(x - player.x, y - player.y) < 70) continue;
    placeHop(player, x, y);
    return;
  }
  for (let i = 0; i < 12; i++) {
    const x = 80 + game.rng() * (ARENA.w - 160);
    const y = 80 + game.rng() * (ARENA.h - 160);
    if (!hitAt(game, player, x, y)) {
      placeHop(player, x, y);
      return;
    }
  }
  placeHop(player, ARENA.w / 2, ARENA.h / 2);
}

function placeHop(player, x, y) {
  player.x = x;
  player.y = y;
  player.drawing = false;
  player.breakNext = true;
  player.gapCd = 8;
  player.holeTicks = 0;
  player.iframes = Math.max(player.iframes, 6);
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

const PICKUP_WEIGHTS = [
  ["latency", 3],
  ["jitter", 3],
  ["loss", 3],
  ["overclock", 3],
  ["drift", 3],
  ["bloat", 2],
  ["ddos", 2],
  ["qos", 3],
  ["route", 3],
  ["ghost", 2],
  ["trim", 2],
  ["hole", 2],
  ["fec", 2],
  ["teleport", 2],
  ["firewall", 2],
  ["edge", 2],
  ["bandwidth", 3],
];

function maybeSpawnPickups(game) {
  if (game.pickups.length >= MAX_PICKUPS) return;
  if (game.nowMs < game.nextPickupAt) return;
  game.nextPickupAt = game.nowMs + PICKUP_EVERY_MS;
  spawnPickup(game, weightedKind(game));
}

export function spawnPickup(game, kind = weightedKind(game)) {
  for (let i = 0; i < 16; i++) {
    const x = 70 + game.rng() * (ARENA.w - 140);
    const y = 70 + game.rng() * (ARENA.h - 140);
    const crowded = game.players.some(
      (p) => p.alive && (p.x - x) ** 2 + (p.y - y) ** 2 < 90 ** 2,
    );
    if (crowded) continue;
    game.pickups.push({
      id: game.nextPickupId++,
      x,
      y,
      kind,
      attack: !!EFFECTS[kind]?.attack,
    });
    return;
  }
}

export function spawnBurst(game, n = 4) {
  for (let i = 0; i < n; i++) spawnPickup(game);
}

function weightedKind(game) {
  const total = PICKUP_WEIGHTS.reduce((s, row) => s + row[1], 0);
  let roll = game.rng() * total;
  for (const [kind, weight] of PICKUP_WEIGHTS) {
    roll -= weight;
    if (roll <= 0) return kind;
  }
  return EFFECT_IDS[0];
}

function leaderOf(players) {
  let best = null;
  for (const player of players) {
    if (!best || player.roundScore > best.roundScore) best = player;
  }
  return best;
}

export function endRound(game, reason, winner) {
  if (game.phase !== "playing" && game.phase !== "countdown") return;
  game.phase = "ended";
  game.endLeft = game.endTicks;
  game.endReason = reason;
  game.winnerId = winner ? winner.id : null;
  if (winner) winner.roundScore += WIN_BONUS;
  if (!game.committed) {
    game.committed = true;
    game.roundLocked = true;
    game.pendingCommit = game.players
      .filter((p) => p.inRound)
      .map((p) => ({
        name: p.name,
        score: p.roundScore,
        kills: p.roundKills,
        win: !!(winner && p.id === winner.id),
      }));
  }
  pushEvent(game, {
    type: "winner",
    name: winner ? winner.name : null,
    reason,
    round: game.round,
  });
}

export function requestReady(game, player) {
  if (!player?.connected) return { ok: false, reason: "offline" };
  if (game.phase === "playing" || game.phase === "countdown" || game.phase === "arming") {
    return { ok: false, reason: "busy" };
  }
  if (game.phase !== "lobby" && game.phase !== "ended") return { ok: false, reason: "busy" };
  const roster = game.players.filter((p) => p.connected);
  if (!roster.length) return { ok: false, reason: "empty" };
  game.phase = "arming";
  game.readyLeft = game.readyTicks;
  game.readyById = player.id;
  game.readyByName = player.name;
  pushEvent(game, { type: "arming", name: player.name, seconds: Math.round(game.readyTicks / TICK_HZ) });
  return { ok: true };
}

export function cancelReady(game, player) {
  if (game.phase !== "arming") return { ok: false, reason: "idle" };
  if (!player?.connected) return { ok: false, reason: "offline" };
  if (player.id === game.readyById) return { ok: false, reason: "self" };
  const name = player.name;
  game.readyLeft = 0;
  game.readyById = null;
  game.readyByName = null;
  enterLobby(game);
  pushEvent(game, { type: "arm-cancel", name });
  return { ok: true, name };
}

export function forceEnd(game) {
  if (game.phase === "arming") {
    game.readyLeft = 0;
    game.readyById = null;
    game.readyByName = null;
    enterLobby(game);
    pushEvent(game, { type: "arm-cancel", name: "Host" });
    return;
  }
  if (game.phase === "countdown") {
    game.round = Math.max(0, game.round - 1);
    enterLobby(game);
    return;
  }
  if (game.phase !== "playing") return;
  const contenders = game.players.filter((p) => p.alive && !p.waiting);
  endRound(game, "host", leaderOf(contenders));
}

export function abortToLobby(game) {
  game.pendingCommit = null;
  game.committed = true;
  game.roundLocked = true;
  game.winnerId = null;
  game.round = 0;
  enterLobby(game);
  for (const p of game.players) {
    p.roundScore = 0;
    p.roundKills = 0;
    p.inRound = false;
  }
}

function enterLobby(game) {
  game.phase = "lobby";
  game.announceTicks = 0;
  game.pickups = [];
  game.trail.length = 0;
  game.grid.clear();
  game.epoch += 1;
  for (const p of game.players) {
    p.alive = false;
    p.waiting = false;
    p.effects = [];
    p.shield = false;
    p.queue = [];
    p.render = [];
    p.ink = [];
    p.inkLen = 0;
    p.deathX = null;
    p.deathY = null;
    p.bloatHoldMs = 0;
  }
}

function pushEvent(game, event) {
  game.events.push(event);
  if (game.events.length > 40) game.events.shift();
}

export function eventText(event) {
  const spec = event.id ? EFFECTS[event.id] : null;
  switch (event.type) {
    case "arming":
      return `${event.name} started the countdown`;
    case "arm-cancel":
      return event.name === "Host"
        ? "Host cancelled the countdown"
        : `${event.name} isn't ready — countdown cancelled`;
    case "countdown":
      return `Round ${event.round} · 3…2…1`;
    case "joke":
      return `${event.name} took Bandwidth · +1000 Mbps!`;
    case "go":
      return `Round ${event.round} is live`;
    case "out":
      if (event.reason === "wall") return `${event.name} hit the wall`;
      if (event.reason === "disconnect") return `${event.name} dropped offline`;
      if (event.killer) return `${event.name} crashed into ${event.killer}`;
      return `${event.name} crossed their own trail`;
    case "fec":
      return `${event.name}'s FEC shield ate the crash`;
    case "blocked":
      return `${event.name}'s firewall dropped ${spec?.name || "an attack"}`;
    case "attack":
      return event.src
        ? `${event.src} landed ${spec?.name || event.id} on ${event.name}`
        : `${event.name} is hit by ${spec?.name || event.id}`;
    case "buff":
      return `${event.name} took ${spec?.name || event.id}`;
    case "ddos":
      return event.hit ? `${event.name} flooded the arena` : `${event.name} swung at an empty room`;
    case "whiff":
      return `${event.name} found nobody to impair`;
    case "burst":
      return `${event.name}'s buffer dumped`;
    case "winner":
      if (!event.name) return `Round ${event.round} ended with nobody left`;
      if (event.reason === "time") return `Time. ${event.name} takes the round`;
      if (event.reason === "host") return `Host called it. ${event.name} takes the round`;
      return `${event.name} is the last route standing`;
    default:
      return "";
  }
}

export function forecast(player, ms = PREDICT_MS) {
  const steps = Math.max(2, Math.round(ms / (1000 / TICK_HZ)));
  let x = player.x;
  let y = player.y;
  let angle = player.angle;
  const speed = BASE_SPEED * speedMul(player, player._now ?? 0);
  const turn = player.steer * BASE_TURN * turnMul(player, player._now ?? 0);
  const pts = [];
  const stride = 2;
  for (let i = 0; i < steps; i++) {
    angle += turn * (1 / TICK_HZ);
    x += Math.cos(angle) * speed * (1 / TICK_HZ);
    y += Math.sin(angle) * speed * (1 / TICK_HZ);
    if (i % stride === stride - 1) pts.push([Math.round(x), Math.round(y)]);
  }
  return pts;
}

export function predictionsFor(game, viewer) {
  if (!viewer || !hasEdge(viewer, game.nowMs)) return [];
  const out = [];
  for (const player of game.players) {
    if (!player.alive || player.id === viewer.id) continue;
    player._now = game.nowMs;
    out.push({ id: player.id, color: player.color, pts: forecast(player, PREDICT_MS) });
  }
  return out;
}

export function debugPlaying(game) {
  game.phase = "playing";
  game.roundStartMs = game.nowMs;
  game.roundLocked = false;
  game.committed = false;
  if (!game.starters) game.starters = game.players.filter((p) => p.alive).length;
}

export function placePlayer(player, x, y, angle = player.angle) {
  player.x = x;
  player.y = y;
  player.angle = angle;
  player.alive = true;
  player.waiting = false;
  player.inRound = true;
  player.spawnGrace = 0;
  player.iframes = 0;
  player.connected = true;
  player.armed = true;
  player.drawing = true;
  player.gapCd = 90;
}

export function paintTrail(game, owner, points) {
  for (const [x, y] of points) {
    const pt = { x, y, ownerId: owner.id, tick: game.tick - NECK_TICKS - 2, on: true };
    game.trail.push(pt);
    const key = cellKey(x, y);
    let bucket = game.grid.get(key);
    if (!bucket) {
      bucket = [];
      game.grid.set(key, bucket);
    }
    bucket.push(pt);
  }
}

export function advanceTicks(game, n) {
  for (let i = 0; i < n; i++) step(game);
}

export function publicPlayer(player, game) {
  return {
    id: player.id,
    name: player.name,
    color: player.color,
    x: Math.round(player.x * 10) / 10,
    y: Math.round(player.y * 10) / 10,
    angle: Math.round(player.angle * 1000) / 1000,
    alive: player.alive,
    waiting: player.waiting,
    connected: player.connected,
    inRound: player.inRound,
    drawing: player.drawing,
    shield: !!player.shield,
    roundScore: Math.round(player.roundScore),
    kills: player.roundKills,
    deltaQ: qualityAttenuation(player, game.nowMs),
    effects: effectChips(player, game.nowMs).map((e) => ({
      id: e.id,
      ms: e.ms,
      from: e.from,
    })),
    deathX: player.deathX == null ? null : Math.round(player.deathX),
    deathY: player.deathY == null ? null : Math.round(player.deathY),
  };
}

export { ARENA, PLAYER_COLORS };
