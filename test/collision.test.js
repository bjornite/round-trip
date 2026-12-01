import assert from "node:assert/strict";
import test from "node:test";
import { ARENA, NECK_TICKS } from "../shared/constants.js";
import {
  addPlayer,
  advanceTicks,
  createGame,
  debugPlaying,
  enqueueInput,
  paintTrail,
  placePlayer,
  trailHit,
} from "../server/sim.js";

function world(extra = {}) {
  return createGame({ seed: 3, pickups: false, gaps: false, ...extra });
}

function solo(game, name, x, y, angle = 0) {
  const player = addPlayer(game, { token: name, name });
  placePlayer(player, x, y, angle);
  return player;
}

test("walls eliminate and nobody is credited", () => {
  const game = world();
  const player = solo(game, "Wall", 1590, 450, 0);
  debugPlaying(game);
  game.starters = 1;
  advanceTicks(game, 1);
  assert.equal(player.alive, false);
  assert.equal(player.roundKills, 0);
  assert.equal(game.events.at(-1).reason, "wall");
});

test("a trail hit credits the owner and a gap does not", () => {
  const game = world();
  const prey = solo(game, "Prey", 200, 200, 0);
  const hunter = solo(game, "Hunter", 100, 100, 0);
  debugPlaying(game);
  game.starters = 2;
  paintTrail(game, hunter, [
    [410, 400],
    [414, 400],
    [418, 400],
  ]);
  assert.equal(trailHit(game, prey), null);
  placePlayer(prey, 410, 400, 0);
  assert.equal(trailHit(game, prey).ownerId, hunter.id);

  const hole = world();
  const walker = solo(hole, "Walker", 430, 400, 0);
  const ink = solo(hole, "Ink", 100, 100, 0);
  paintTrail(hole, ink, [
    [360, 400],
    [364, 400],
    [500, 400],
    [504, 400],
  ]);
  assert.equal(trailHit(hole, walker), null);
  placePlayer(walker, 364, 400, 0);
  assert.ok(trailHit(hole, walker));
});

test("your own neck is safe and older ink is not", () => {
  const game = world();
  const player = solo(game, "Loop", 400, 450, 0);
  debugPlaying(game);
  game.starters = 1;
  advanceTicks(game, 20);
  assert.equal(player.alive, true);
  assert.ok(player.render.length > NECK_TICKS);

  paintTrail(game, player, [
    [520, 450],
    [524, 450],
    [528, 450],
  ]);
  placePlayer(player, 500, 450, 0);
  advanceTicks(game, 2);
  assert.equal(player.alive, false);
  assert.equal(player.roundKills, 0);
  assert.equal(game.events.at(-1).reason, "trail");
  assert.equal(game.events.at(-1).killer, null);
});

test("FEC shield survives one crash and the next one eliminates", () => {
  const game = world();
  const player = solo(game, "Shield", 1590, 450, 0);
  player.shield = true;
  debugPlaying(game);
  game.starters = 1;
  advanceTicks(game, 1);
  assert.equal(player.alive, true);
  assert.equal(player.shield, false);
  assert.ok(player.iframes > 0);
  assert.equal(game.events.some((event) => event.type === "fec"), true);

  player.iframes = 0;
  placePlayer(player, 1590, 450, 0);
  advanceTicks(game, 1);
  assert.equal(player.alive, false);
});

test("a disconnected player is removed after the grace period", () => {
  const game = world();
  const player = solo(game, "Link", 80, 450, 0);
  debugPlaying(game);
  game.starters = 1;
  player.connected = false;
  player.disconnectedAt = game.nowMs;
  advanceTicks(game, 239);
  assert.equal(player.alive, true);
  advanceTicks(game, 2);
  assert.equal(player.alive, false);
  assert.equal(game.events.at(-1).reason, "disconnect");
  assert.ok(player.x < ARENA.w - 20);
});

test("steering input turns the curve and straight input does not", () => {
  const game = world();
  const player = solo(game, "Steer", 400, 450, 0);
  debugPlaying(game);
  enqueueInput(game, player, { seq: 1, steer: 1, recvMs: 0 });
  advanceTicks(game, 10);
  assert.ok(player.angle > 0.5);
  const held = player.angle;
  enqueueInput(game, player, { seq: 2, steer: 0, recvMs: game.nowMs });
  advanceTicks(game, 5);
  assert.ok(Math.abs(player.angle - held) < 0.05);
});
