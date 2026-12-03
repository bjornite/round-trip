import assert from "node:assert/strict";
import test from "node:test";
import { READY_SECONDS, TICK_HZ } from "../shared/constants.js";
import {
  addPlayer,
  advanceTicks,
  cancelReady,
  createGame,
  endRound,
  eventText,
  requestReady,
  startRound,
} from "../server/sim.js";

function room(extra = {}) {
  const game = createGame({ seed: 4, pickups: false, gaps: false, ...extra });
  const ada = addPlayer(game, { token: "ada", name: "Ada" });
  const bea = addPlayer(game, { token: "bea", name: "Bea" });
  return { game, ada, bea };
}

test("a player countdown lasts the published length and then starts the round", () => {
  const { game, ada } = room();
  assert.equal(game.readyTicks, READY_SECONDS * TICK_HZ);
  assert.equal(requestReady(game, ada).ok, true);
  assert.equal(game.phase, "arming");
  assert.equal(game.readyByName, "Ada");
  advanceTicks(game, game.readyTicks - 1);
  assert.equal(game.phase, "arming");
  advanceTicks(game, 1);
  assert.equal(game.phase, "countdown");
  advanceTicks(game, game.countdownTicks);
  assert.equal(game.phase, "playing");
  assert.equal(game.players.every((player) => player.alive), true);
});

test("another player can cancel, the starter cannot, and the name is recorded", () => {
  const { game, ada, bea } = room({ readyTicks: 40 });
  assert.equal(requestReady(game, ada).ok, true);
  assert.equal(cancelReady(game, ada).ok, false);
  assert.equal(game.phase, "arming");
  advanceTicks(game, 3);
  const left = game.readyLeft;
  assert.equal(requestReady(game, bea).ok, false);
  assert.equal(game.readyLeft, left);
  assert.equal(game.readyById, ada.id);
  const cancelled = cancelReady(game, bea);
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.name, "Bea");
  assert.equal(game.phase, "lobby");
  const event = game.events.at(-1);
  assert.equal(event.type, "arm-cancel");
  assert.equal(event.name, "Bea");
  assert.match(eventText(event), /Bea isn't ready/);
  advanceTicks(game, 20);
  assert.equal(game.phase, "lobby");
});

test("the countdown can be armed and cancelled after the scoreboard", () => {
  const { game, ada, bea } = room({ countdownTicks: 2, roundLimitMs: 500, endTicks: 90 });
  assert.equal(startRound(game), true);
  advanceTicks(game, game.countdownTicks);
  assert.equal(game.phase, "playing");
  endRound(game, "host", ada);
  assert.equal(game.phase, "ended");
  assert.equal(requestReady(game, bea).ok, true);
  assert.equal(game.phase, "arming");
  assert.equal(cancelReady(game, ada).ok, true);
  assert.equal(game.phase, "lobby");
  assert.match(eventText(game.events.at(-1)), /Ada isn't ready/);
});

test("the host can still start immediately, including during a player countdown", () => {
  const { game, ada } = room({ readyTicks: 80, countdownTicks: 4 });
  assert.equal(startRound(game), true);
  assert.equal(game.phase, "countdown");
  game.phase = "lobby";
  requestReady(game, ada);
  assert.equal(game.phase, "arming");
  assert.equal(startRound(game), true);
  assert.equal(game.phase, "countdown");
  assert.equal(game.round, 2);
});
