import assert from "node:assert/strict";
import test from "node:test";
import {
  BASE_SPEED,
  TICK_HZ,
  TRAIL_GROWTH_PER_SEC,
  TRAIL_MAX_LEN,
  TRAIL_PICKUP_BONUS,
  TRAIL_START_LEN,
} from "../shared/constants.js";
import { appendTrail } from "../shared/trails.js";
import { frameFor, peekFull } from "../server/snapshot.js";
import {
  addPlayer,
  advanceTicks,
  createGame,
  debugPlaying,
  placePlayer,
  trailHit,
} from "../server/sim.js";

function solo() {
  const game = createGame({ seed: 5, pickups: false, gaps: false });
  const player = addPlayer(game, { token: "worm", name: "Worm" });
  placePlayer(player, 200, 450, 0);
  debugPlaying(game);
  game.starters = 1;
  return { game, player };
}

function close(actual, expected, eps = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} !~ ${expected}`);
}

test("trail length grows with time survived, pickups, and then caps", () => {
  const { game, player } = solo();
  assert.equal(player.trailBudget, TRAIL_START_LEN);
  advanceTicks(game, TICK_HZ);
  close(player.trailBudget, TRAIL_START_LEN + TRAIL_GROWTH_PER_SEC);
  assert.ok(player.inkLen > 0);
  assert.ok(player.inkLen <= player.trailBudget + 1e-6);

  const before = player.trailBudget;
  game.pickups.push({ id: 1, x: player.x, y: player.y, kind: "firewall", attack: false });
  advanceTicks(game, 1);
  close(
    player.trailBudget,
    Math.min(TRAIL_MAX_LEN, before + TRAIL_GROWTH_PER_SEC / TICK_HZ + TRAIL_PICKUP_BONUS),
  );

  player.trailBudget = TRAIL_MAX_LEN - 1;
  advanceTicks(game, TICK_HZ);
  assert.equal(player.trailBudget, TRAIL_MAX_LEN);
});

test("an expired segment no longer kills and leaves the snapshot", () => {
  const { game, player } = solo();
  advanceTicks(game, 1);
  const expired = { n: player.ink[0].n, x: player.ink[0].x, y: player.ink[0].y };
  advanceTicks(game, 90);
  assert.equal(player.alive, true);
  assert.ok(player.inkLen <= player.trailBudget + 1e-6);
  assert.ok(player.inkLen > player.trailBudget - BASE_SPEED / TICK_HZ - 1);
  assert.ok(!player.ink.some((pt) => pt.n === expired.n));
  assert.ok(!player.render.some((pt) => pt.n === expired.n));

  const ghost = addPlayer(game, { token: "ghost", name: "Ghost" });
  placePlayer(ghost, expired.x, expired.y, 0);
  assert.equal(trailHit(game, ghost), null);

  const live = player.ink[player.ink.length - 1];
  placePlayer(ghost, live.x, live.y, 0);
  assert.equal(trailHit(game, ghost).ownerId, player.id);

  const full = peekFull(game);
  const packed = full.trails.find((trail) => trail.id === player.id).pts;
  assert.ok(!packed.some((pt) => pt[0] === expired.n));
  assert.equal(packed[0][0], player.ink[0].n);

  const client = {
    needsFull: false,
    epoch: game.epoch,
    sent: new Map([[player.id, player.ink[0].n]]),
  };
  const frame = frameFor(game, client);
  assert.equal(frame.full, false);
  const delta = frame.deltas.find((row) => row.id === player.id);
  assert.equal(delta.from, player.ink[0].n);
  assert.ok(delta.pts.every((pt) => pt[0] >= delta.from));
  assert.ok(!delta.pts.some((pt) => pt[0] === expired.n));
});

test("trail growth is deterministic", () => {
  function run(seed) {
    const game = createGame({ seed, pickups: false, gaps: false });
    const player = addPlayer(game, { token: "worm", name: "Worm" });
    placePlayer(player, 240, 450, 0);
    debugPlaying(game);
    advanceTicks(game, 60);
    return [player.trailBudget, player.inkLen, player.ink[0].n, player.ink.at(-1).x, player.x];
  }
  assert.deepEqual(run(4), run(4));
  assert.deepEqual(run(4), run(9));
});

test("a client drops trail points older than the snapshot", () => {
  const kept = appendTrail(
    [
      { n: 1, x: 0, y: 0, b: 1 },
      { n: 2, x: 5, y: 0, b: 0 },
      { n: 3, x: 10, y: 0, b: 0 },
    ],
    [{ n: 4, x: 15, y: 0, b: 0 }],
    3,
  );
  assert.deepEqual(kept.map((pt) => pt.n), [3, 4]);
});
