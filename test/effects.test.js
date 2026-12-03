import assert from "node:assert/strict";
import test from "node:test";
import {
  BASE_SPEED,
  BASE_TURN,
  BLOAT_HOLD_MS,
  DDOS_LATENCY_MS,
  DDOS_LOSS,
  DDOS_SPEED,
  DDOS_TURN,
  DRIFT_MUL,
  HOLE_TICKS,
  JITTER_MAX_MS,
  LATENCY_MS,
  LOSS_P,
  OVERCLOCK_MUL,
  PICKUP_POINTS,
  QOS_MUL,
  ROUTE_MUL,
  SURVIVAL_PER_SEC,
  TICK_HZ,
  TRAIL_GROWTH_PER_SEC,
  TRIM_KEEP,
  nowFromTick,
} from "../shared/constants.js";
import {
  addedLatency,
  hasFirewall,
  hasGhost,
  hudStats,
  lossProb,
  qualityAttenuation,
  speedMul,
  turnMul,
} from "../server/effects.js";
import {
  addPlayer,
  advanceTicks,
  applyPickup,
  createGame,
  debugPlaying,
  enqueueInput,
  eventText,
  forecast,
  give,
  paintTrail,
  placePlayer,
  predictionsFor,
} from "../server/sim.js";

function world() {
  return createGame({ seed: 11, pickups: false, gaps: false, roundLimitMs: 120000 });
}

function person(game, name, x, y, angle = 0) {
  const player = addPlayer(game, { token: name, name });
  placePlayer(player, x, y, angle);
  return player;
}

function ready(game) {
  debugPlaying(game);
  game.starters = 1;
  game.roundLimitMs = 120000;
}

test("latency spike holds steering for 300 ms", () => {
  const game = world();
  const player = person(game, "Lag", 400, 450, 0);
  ready(game);
  give(game, player, "latency", null);
  enqueueInput(game, player, { seq: 1, steer: 1, recvMs: 0 });
  advanceTicks(game, 8);
  assert.equal(nowFromTick(game.tick) < LATENCY_MS, true);
  assert.equal(player.lastSteer, 0);
  assert.equal(player.angle, 0);
  advanceTicks(game, 1);
  assert.ok(nowFromTick(game.tick) >= LATENCY_MS);
  assert.equal(player.lastSteer, 1);
  assert.ok(player.angle > 0);
  assert.ok(player.lastInputToMoveMs >= LATENCY_MS);
  assert.equal(hudStats(player, game.nowMs).addedDelayMs, LATENCY_MS);
  assert.equal(qualityAttenuation(player, game.nowMs), LATENCY_MS);
});

test("jitter delays each input and wobbles the heading", () => {
  const game = world();
  const player = person(game, "Jit", 400, 450, 0);
  ready(game);
  give(game, player, "jitter", null);
  game.rng = () => 0.5;
  enqueueInput(game, player, { seq: 1, steer: 1, recvMs: 0 });
  const delay = JITTER_MAX_MS * 0.5;
  advanceTicks(game, 3);
  assert.ok(game.nowMs < delay);
  assert.equal(player.lastSteer, 0);
  advanceTicks(game, 1);
  assert.ok(game.nowMs >= delay);
  assert.equal(player.lastSteer, 1);

  const wobble = person(game, "Wob", 800, 450, 0);
  wobble.wobble = Math.PI / 2;
  give(game, wobble, "jitter", null);
  const before = wobble.angle;
  advanceTicks(game, 1);
  assert.ok(wobble.angle > before);
  assert.equal(hudStats(wobble, game.nowMs).jitterMs, JITTER_MAX_MS / 2);
});

test("packet loss drops inputs and can zero a tick", () => {
  const game = world();
  const player = person(game, "Drop", 400, 450, 0);
  ready(game);
  give(game, player, "loss", null);
  const rolls = [0.01, 0.95];
  game.rng = () => rolls.shift();
  assert.equal(enqueueInput(game, player, { seq: 1, steer: 1, recvMs: 0 }).dropped, true);
  assert.equal(player.queue.length, 0);
  assert.equal(enqueueInput(game, player, { seq: 2, steer: -1, recvMs: 0 }).dropped, false);
  assert.equal(player.queue.length, 1);
  assert.ok(Math.abs(lossProb(player, game.nowMs) - LOSS_P) < 1e-9);
  assert.equal(qualityAttenuation(player, game.nowMs), Math.round(250 * LOSS_P));

  player.queue = [{ seq: 3, steer: 1, recvMs: 0, readyMs: 0, held: false }];
  game.rng = () => 0;
  advanceTicks(game, 1);
  assert.equal(player.steer, 0);

  const clean = person(game, "Keep", 900, 450, 0);
  give(game, clean, "loss", null);
  clean.queue = [{ seq: 1, steer: 1, recvMs: 0, readyMs: 0, held: false }];
  game.rng = () => 0.99;
  advanceTicks(game, 1);
  assert.equal(clean.steer, 1);
});

test("traffic shaping slows you and line rate speeds an opponent up", () => {
  const game = world();
  const slow = person(game, "Slow", 200, 200, 0);
  const fast = person(game, "Fast", 200, 500, 0);
  const base = person(game, "Base", 200, 700, 0);
  ready(game);
  game.starters = 3;
  assert.ok(QOS_MUL < 1);
  assert.ok(OVERCLOCK_MUL > 1);
  give(game, slow, "qos", slow);
  give(game, fast, "overclock", null);
  advanceTicks(game, TICK_HZ);
  const baseDx = base.x - 200;
  assert.ok(Math.abs(baseDx - BASE_SPEED) < 1);
  assert.ok(Math.abs((slow.x - 200) / baseDx - QOS_MUL) < 0.02);
  assert.ok(Math.abs((fast.x - 200) / baseDx - OVERCLOCK_MUL) < 0.02);
  assert.equal(speedMul(slow, game.nowMs), QOS_MUL);
  assert.equal(speedMul(fast, game.nowMs), OVERCLOCK_MUL);
  assert.ok(slow.alive && fast.alive && base.alive);
});

test("bufferbloat queues the turn and then dumps it", () => {
  const game = world();
  const player = person(game, "Bloat", 400, 450, 0);
  ready(game);
  give(game, player, "bloat", null);
  enqueueInput(game, player, { seq: 1, steer: 1, recvMs: 0 });
  enqueueInput(game, player, { seq: 2, steer: 1, recvMs: 0 });
  advanceTicks(game, 13);
  assert.ok(game.nowMs < BLOAT_HOLD_MS);
  assert.equal(player.angle, 0);
  assert.ok(player.bloatHoldMs > 0);
  advanceTicks(game, 1);
  assert.ok(game.nowMs >= BLOAT_HOLD_MS);
  const expected = BASE_TURN * (game.nowMs / 1000);
  assert.ok(Math.abs(player.angle - expected) < 1e-6, `${player.angle} !~ ${expected}`);
});

test("DDoS impairs everyone else and leaves the attacker clean", () => {
  const game = world();
  const attacker = person(game, "Bot", 400, 400, 0);
  const one = person(game, "One", 700, 400, 0);
  const two = person(game, "Two", 400, 700, 0);
  ready(game);
  two.effects.push({ id: "firewall", until: 10_000, sourceName: "Two" });
  applyPickup(game, attacker, "ddos");
  assert.equal(attacker.effects.some((e) => e.id === "ddos"), false);
  assert.equal(addedLatency(one, game.nowMs), DDOS_LATENCY_MS);
  assert.equal(lossProb(one, game.nowMs), DDOS_LOSS);
  assert.ok(DDOS_SPEED > 1);
  assert.ok(DDOS_TURN < 1);
  assert.ok(Math.abs(speedMul(one, game.nowMs) - DDOS_SPEED) < 1e-9);
  assert.ok(Math.abs(turnMul(one, game.nowMs) - DDOS_TURN) < 1e-9);
  assert.equal(one.effects.some((e) => e.id === "ddos"), true);
  assert.equal(two.effects.some((e) => e.id === "ddos"), false);
  assert.equal(hasFirewall(two, game.nowMs), true);
});

test("route flap widens the turn and route optimisation sharpens it", () => {
  const game = world();
  const wide = person(game, "Wide", 300, 200, 0);
  const sharp = person(game, "Sharp", 300, 450, 0);
  const plain = person(game, "Plain", 1000, 700, 0);
  ready(game);
  game.starters = 3;
  give(game, wide, "drift", null);
  give(game, sharp, "route", null);
  wide.spawnGrace = 500;
  sharp.spawnGrace = 500;
  plain.spawnGrace = 500;
  enqueueInput(game, wide, { seq: 1, steer: 1, recvMs: 0 });
  enqueueInput(game, sharp, { seq: 1, steer: 1, recvMs: 0 });
  enqueueInput(game, plain, { seq: 1, steer: 1, recvMs: 0 });
  advanceTicks(game, TICK_HZ);
  assert.ok(Math.abs(plain.angle - BASE_TURN) < 0.05);
  assert.ok(DRIFT_MUL < 1);
  assert.ok(Math.abs(wide.angle / plain.angle - DRIFT_MUL) < 0.05);
  assert.ok(Math.abs(sharp.angle / plain.angle - ROUTE_MUL) < 0.05);
  assert.ok(wide.angle < plain.angle);
  assert.ok(sharp.angle > plain.angle);
});

test("route optimisation tightens the turn", () => {
  const game = world();
  const sharp = person(game, "Sharp", 300, 300, 0);
  const plain = person(game, "Plain", 1000, 600, 0);
  ready(game);
  game.starters = 2;
  give(game, sharp, "route", null);
  sharp.spawnGrace = 500;
  plain.spawnGrace = 500;
  enqueueInput(game, sharp, { seq: 1, steer: 1, recvMs: 0 });
  enqueueInput(game, plain, { seq: 1, steer: 1, recvMs: 0 });
  advanceTicks(game, TICK_HZ);
  assert.ok(Math.abs(plain.angle - BASE_TURN) < 0.05);
  assert.ok(Math.abs(sharp.angle / plain.angle - ROUTE_MUL) < 0.05);
});

test("a firewall drops an incoming attack", () => {
  const game = world();
  const player = person(game, "Fw", 400, 450, 0);
  const foe = person(game, "Foe", 800, 450, 0);
  ready(game);
  give(game, player, "firewall", player);
  const landed = give(game, player, "latency", foe);
  assert.equal(landed, false);
  assert.equal(player.effects.some((e) => e.id === "latency"), false);
  assert.equal(hasFirewall(player, game.nowMs), true);
  assert.equal(game.events.some((event) => event.type === "blocked"), true);
});

test("anycast hops ahead without drawing the jump", () => {
  const game = world();
  const player = person(game, "Hop", 400, 450, 0);
  ready(game);
  give(game, player, "teleport", player);
  assert.ok(Math.hypot(player.x - 400, player.y - 450) > 100);
  assert.equal(player.drawing, false);
  assert.equal(player.alive, true);
});

test("edge cache publishes the other players' upcoming path", () => {
  const game = world();
  const watcher = person(game, "Edge", 400, 450, 0);
  const other = person(game, "Other", 800, 450, 0);
  other.steer = 1;
  ready(game);
  assert.deepEqual(predictionsFor(game, watcher), []);
  give(game, watcher, "edge", watcher);
  const paths = predictionsFor(game, watcher);
  assert.equal(paths.length, 1);
  assert.equal(paths[0].id, other.id);
  assert.ok(paths[0].pts.length >= 4);
  const direct = forecast(other, 800);
  assert.ok(direct.at(-1)[1] > other.y);
});

test("FEC is a one-shot charge", () => {
  const game = world();
  const player = person(game, "Fec", 1590, 450, 0);
  ready(game);
  give(game, player, "fec", player);
  assert.equal(player.shield, true);
  advanceTicks(game, 1);
  assert.equal(player.alive, true);
  assert.equal(player.shield, false);
  player.iframes = 0;
  placePlayer(player, 1590, 450, 0);
  advanceTicks(game, 1);
  assert.equal(player.alive, false);
});

test("attacks from a packet hit the nearest other player", () => {
  const game = world();
  const me = person(game, "Me", 400, 450, 0);
  const near = person(game, "Near", 460, 450, 0);
  const far = person(game, "Far", 1200, 800, 0);
  ready(game);
  applyPickup(game, me, "overclock");
  assert.equal(near.effects.some((e) => e.id === "overclock"), true);
  assert.equal(far.effects.some((e) => e.id === "overclock"), false);
  assert.equal(me.effects.some((e) => e.id === "overclock"), false);
  assert.ok(speedMul(near, game.nowMs) > 1);
  assert.equal(speedMul(me, game.nowMs), 1);
});

test("a GRE tunnel passes through ink and still dies on a wall", () => {
  const game = world();
  const player = person(game, "Ghost", 200, 400, 0);
  const ink = person(game, "Ink", 100, 100, 0);
  ready(game);
  game.starters = 2;
  paintTrail(game, ink, [
    [240, 400],
    [244, 400],
    [248, 400],
  ]);
  give(game, player, "ghost", player);
  placePlayer(player, 230, 400, 0);
  assert.equal(hasGhost(player, game.nowMs), true);
  advanceTicks(game, 4);
  assert.equal(player.alive, true);
  assert.ok(player.x > 248);
  placePlayer(player, 1590, 450, 0);
  advanceTicks(game, 1);
  assert.equal(player.alive, false);
});

test("TTL trim shortens your own ink and a null route opens a gap", () => {
  const game = world();
  const player = person(game, "Trim", 200, 450, 0);
  ready(game);
  advanceTicks(game, TICK_HZ * 3);
  const before = player.inkLen;
  assert.ok(before > 200);
  give(game, player, "trim", player);
  assert.ok(player.inkLen <= before * TRIM_KEEP + 8);
  assert.ok(player.trailBudget <= before * TRIM_KEEP + 1);
  give(game, player, "hole", player);
  assert.equal(player.drawing, false);
  assert.equal(player.holeTicks, HOLE_TICKS);
  advanceTicks(game, 3);
  assert.equal(player.drawing, false);
});

test("bandwidth is a flashy pickup with no gameplay effect", () => {
  const game = world();
  const joke = person(game, "Joke", 200, 400, 0);
  const twin = person(game, "Twin", 200, 700, 0);
  ready(game);
  game.starters = 2;
  game.pickups.push({ id: 9, x: joke.x, y: joke.y, kind: "bandwidth", attack: false });
  const budget = joke.trailBudget;
  advanceTicks(game, 1);
  assert.equal(joke.effects.some((e) => e.id === "bandwidth"), true);
  assert.equal(joke.roundScore, SURVIVAL_PER_SEC / TICK_HZ);
  assert.ok(joke.roundScore < PICKUP_POINTS);
  assert.equal(joke.trailBudget, budget + TRAIL_GROWTH_PER_SEC / TICK_HZ);
  assert.equal(twin.trailBudget, joke.trailBudget);
  advanceTicks(game, TICK_HZ - 1);
  assert.ok(Math.abs(joke.x - twin.x) < 1e-6);
  assert.ok(Math.abs(joke.angle - twin.angle) < 1e-9);
  assert.equal(joke.roundScore, twin.roundScore);
  const jokeHud = hudStats(joke, game.nowMs);
  const twinHud = hudStats(twin, game.nowMs);
  assert.equal(jokeHud.addedDelayMs, twinHud.addedDelayMs);
  assert.equal(jokeHud.jitterMs, twinHud.jitterMs);
  assert.equal(jokeHud.loss, twinHud.loss);
  assert.equal(jokeHud.deltaQ, twinHud.deltaQ);
  assert.equal(speedMul(joke, game.nowMs), 1);
  assert.equal(turnMul(joke, game.nowMs), 1);
  const line = eventText(game.events.find((event) => event.type === "joke"));
  assert.match(line, /\+1000 Mbps/);
});
