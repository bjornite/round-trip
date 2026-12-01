import assert from "node:assert/strict";
import test from "node:test";
import {
  ARENA,
  BASE_SPEED,
  HEAD_RADIUS,
  SPAWN_CLEARANCE_MARGIN,
  SPAWN_GRACE_TICKS,
  SPAWN_PATH_GAP,
  SPAWN_SEPARATION,
  TICK_HZ,
  spawnClearancePx,
} from "../shared/constants.js";
import { addPlayer, advanceTicks, createGame, startRound } from "../server/sim.js";

function roster(seed, n) {
  const game = createGame({ seed, pickups: false, gaps: true });
  for (let i = 0; i < n; i++) {
    addPlayer(game, { token: `t${i}`, name: `P${i}` });
  }
  assert.equal(startRound(game), true);
  return game;
}

function wallClearance(x, y, angle) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let t = Infinity;
  const left = HEAD_RADIUS;
  const right = ARENA.w - HEAD_RADIUS;
  const top = HEAD_RADIUS;
  const bottom = ARENA.h - HEAD_RADIUS;
  if (dx > 1e-9) t = Math.min(t, (right - x) / dx);
  else if (dx < -1e-9) t = Math.min(t, (left - x) / dx);
  if (dy > 1e-9) t = Math.min(t, (bottom - y) / dy);
  else if (dy < -1e-9) t = Math.min(t, (top - y) / dy);
  return t;
}

function pointSegDistance(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  let u = len2 > 0 ? ((px - ax) * abx + (py - ay) * aby) / len2 : 0;
  u = Math.max(0, Math.min(1, u));
  return Math.hypot(px - (ax + abx * u), py - (ay + aby * u));
}

function segmentDistance(a, b) {
  return Math.min(
    pointSegDistance(a.x, a.y, b.x, b.y, b.ex, b.ey),
    pointSegDistance(a.ex, a.ey, b.x, b.y, b.ex, b.ey),
    pointSegDistance(b.x, b.y, a.x, a.y, a.ex, a.ey),
    pointSegDistance(b.ex, b.ey, a.x, a.y, a.ex, a.ey),
  );
}

test("spawn clearance is protection travel plus a margin", () => {
  assert.equal(spawnClearancePx(), (BASE_SPEED * SPAWN_GRACE_TICKS) / TICK_HZ + SPAWN_CLEARANCE_MARGIN);
  assert.ok(spawnClearancePx() > (BASE_SPEED * SPAWN_GRACE_TICKS) / TICK_HZ);
});

test("spawns face the centre, stay apart, and do not aim into each other", () => {
  const clearance = spawnClearancePx();
  const cx = ARENA.w / 2;
  const cy = ARENA.h / 2;
  for (const n of [1, 2, 8, 15]) {
    for (const seed of [1, 7, 42]) {
      const game = roster(seed, n);
      const paths = game.players.map((player) => {
        const towardX = cx - player.x;
        const towardY = cy - player.y;
        const toward = Math.hypot(towardX, towardY);
        const dot = (Math.cos(player.angle) * towardX + Math.sin(player.angle) * towardY) / toward;
        assert.ok(dot > 0.98, `seed ${seed} n ${n} heading ${dot}`);
        assert.ok(player.x > HEAD_RADIUS && player.x < ARENA.w - HEAD_RADIUS);
        assert.ok(player.y > HEAD_RADIUS && player.y < ARENA.h - HEAD_RADIUS);
        const ahead = wallClearance(player.x, player.y, player.angle);
        assert.ok(ahead > clearance, `seed ${seed} wall clearance ${ahead}`);
        return {
          x: player.x,
          y: player.y,
          ex: player.x + Math.cos(player.angle) * clearance,
          ey: player.y + Math.sin(player.angle) * clearance,
        };
      });
      for (let i = 0; i < paths.length; i++) {
        for (let j = i + 1; j < paths.length; j++) {
          const apart = Math.hypot(paths[i].x - paths[j].x, paths[i].y - paths[j].y);
          assert.ok(apart >= SPAWN_SEPARATION, `seed ${seed} separation ${apart}`);
          const gap = segmentDistance(paths[i], paths[j]);
          assert.ok(gap >= SPAWN_PATH_GAP, `seed ${seed} path gap ${gap}`);
        }
      }
    }
  }
});

test("spawns are deterministic for a seed", () => {
  function spots(seed) {
    const game = roster(seed, 15);
    return game.players.map((player) => [player.x, player.y, player.angle]);
  }
  assert.deepEqual(spots(7), spots(7));
  assert.notDeepEqual(spots(7), spots(8));
});

test("fifteen idle players survive past spawn protection", () => {
  const extra = SPAWN_CLEARANCE_MARGIN / (BASE_SPEED / TICK_HZ);
  assert.equal(extra, 24);
  for (let seed = 1; seed <= 16; seed++) {
    const game = roster(seed, 15);
    const spawned = game.players.map((player) => ({ x: player.x, y: player.y }));
    advanceTicks(game, game.countdownTicks + SPAWN_GRACE_TICKS + extra);
    assert.equal(game.phase, "playing", `seed ${seed} phase`);
    for (let i = 0; i < game.players.length; i++) {
      const player = game.players[i];
      assert.equal(player.spawnGrace, 0, `seed ${seed} ${player.name} still protected`);
      assert.equal(player.alive, true, `seed ${seed} ${player.name} died early`);
      const moved = Math.hypot(player.x - spawned[i].x, player.y - spawned[i].y);
      assert.ok(moved > spawnClearancePx() - 2, `seed ${seed} only moved ${moved}`);
    }
  }
});
