import assert from "node:assert/strict";
import test from "node:test";
import { pickToast, presentToast } from "../shared/toasts.js";

test("a hit on you becomes a personal toast and bandwidth is a joke", () => {
  const hit = presentToast("Alice landed Jitter on Sam", "Sam");
  assert.equal(hit.text, "You got Jitter from Alice!");
  assert.equal(hit.personal, true);

  const joke = presentToast("Sam took Bandwidth · +1000 Mbps!", "Sam");
  assert.equal(joke.text, "+1000 Mbps!");
  assert.equal(joke.big, true);
  assert.equal(joke.follow, "Bandwidth doesn't fix latency");

  const room = presentToast("Sam took Bandwidth · +1000 Mbps!", null);
  assert.equal(room.text, "+1000 Mbps!");
  assert.equal(room.follow, "Bandwidth doesn't fix latency");

  const picked = pickToast(
    ["Ada took Traffic shaping", "Alice landed Latency spike on Sam", "Bea hit the wall"],
    "Sam",
  );
  assert.equal(picked.text, "You got Latency spike from Alice!");
});

test("someone else's pickup stays a room line", () => {
  const toast = pickToast(["Ada took Traffic shaping"], "Sam");
  assert.equal(toast.text, "Ada took Traffic shaping");
  assert.equal(toast.personal, false);
});
