import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { KILL_POINTS, SURVIVAL_PER_SEC, TICK_HZ, WIN_BONUS } from "../shared/constants.js";
import { sessionBoard } from "../server/snapshot.js";
import { createStore } from "../server/store.js";
import {
  addPlayer,
  advanceTicks,
  createGame,
  debugPlaying,
  paintTrail,
  placePlayer,
} from "../server/sim.js";

function close(actual, expected, eps = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} !~ ${expected}`);
}

test("survival points accrue each second you stay alive", () => {
  const game = createGame({ seed: 1, pickups: false, gaps: false });
  const player = addPlayer(game, { token: "sam", name: "Sam" });
  placePlayer(player, 400, 450, 0);
  debugPlaying(game);
  game.starters = 1;
  advanceTicks(game, TICK_HZ);
  close(player.roundScore, SURVIVAL_PER_SEC);
  assert.equal(player.alive, true);
});

test("a kill pays the trail owner and the last player alive takes the round", () => {
  const game = createGame({ seed: 1, pickups: false, gaps: false });
  const prey = addPlayer(game, { token: "prey", name: "Prey" });
  const hunter = addPlayer(game, { token: "hunter", name: "Hunter" });
  placePlayer(prey, 400, 400, 0);
  placePlayer(hunter, 200, 200, 0);
  paintTrail(game, hunter, [
    [406, 400],
    [410, 400],
    [414, 400],
  ]);
  debugPlaying(game);
  game.starters = 2;
  advanceTicks(game, 1);

  assert.equal(prey.alive, false);
  assert.equal(hunter.roundKills, 1);
  close(hunter.roundScore, KILL_POINTS + WIN_BONUS + SURVIVAL_PER_SEC / TICK_HZ);
  assert.equal(game.phase, "ended");
  assert.equal(game.winnerId, hunter.id);
  assert.equal(game.endReason, "last");
  const committed = game.pendingCommit.find((row) => row.name === "Hunter");
  assert.equal(committed.win, true);
  assert.equal(committed.kills, 1);
  close(committed.score, hunter.roundScore);
});

test("a timed round crowns the higher score", () => {
  const game = createGame({ seed: 1, pickups: false, gaps: false, roundLimitMs: 1000 });
  const lead = addPlayer(game, { token: "a", name: "Ada" });
  const other = addPlayer(game, { token: "b", name: "Bea" });
  placePlayer(lead, 300, 300, 0);
  placePlayer(other, 300, 600, 0);
  lead.roundScore = 40;
  debugPlaying(game);
  game.starters = 2;
  advanceTicks(game, TICK_HZ);
  assert.equal(game.phase, "ended");
  assert.equal(game.endReason, "time");
  assert.equal(game.winnerId, lead.id);
  assert.ok(lead.roundScore >= 40 + WIN_BONUS);
});

test("the session board survives a new store on the same file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "round-trip-"));
  const file = path.join(dir, "leaderboard.json");
  const game = createGame({ seed: 1, pickups: false, gaps: false });
  const player = addPlayer(game, { token: "sam", name: "Sam" });
  placePlayer(player, 400, 450, 0);
  debugPlaying(game);
  game.starters = 1;
  advanceTicks(game, TICK_HZ);
  game.phase = "playing";
  player.roundScore = 80;
  player.roundKills = 2;
  game.roundLocked = false;

  const first = createStore(file);
  assert.deepEqual(sessionBoard(first, game), [
    { rank: 1, name: "Sam", score: 80, wins: 0, kills: 2 },
  ]);
  first.commit([{ name: "Sam", score: 80, kills: 2, win: true }]);

  const reloaded = createStore(file);
  game.roundLocked = true;
  player.roundScore = 80;
  assert.equal(reloaded.rows()[0].wins, 1);
  assert.equal(reloaded.rows()[0].kills, 2);
  assert.equal(sessionBoard(reloaded, game)[0].score, 80);

  reloaded.reset();
  const wiped = createStore(file);
  assert.deepEqual(wiped.rows(), []);
});
