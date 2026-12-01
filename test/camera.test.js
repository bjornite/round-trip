import assert from "node:assert/strict";
import test from "node:test";
import { ARENA } from "../shared/constants.js";
import { chaseScale, fitScale, stepCamera, TRAIL_STROKE } from "../shared/camera.js";

const PHONES = [
  [390, 335],
  [844, 300],
  [375, 226],
  [360, 280],
  [932, 280],
];

test("chase zoom keeps trails several CSS pixels wide on a phone", () => {
  for (const [width, height] of PHONES) {
    const scale = chaseScale(width, height);
    const trail = TRAIL_STROKE * scale;
    assert.ok(trail >= 5, `${width}x${height} trail is ${trail}px`);
    assert.ok(scale > fitScale(width, height) * 2, `${width}x${height} is not zoomed in`);
  }
});

test("the chase camera clamps at the arena edge and eases toward the worm", () => {
  const snapped = stepCamera({}, {
    mode: "chase",
    width: 390,
    height: 320,
    targetX: 0,
    targetY: 0,
    follow: true,
    dt: 16,
  });
  assert.equal(snapped.chase, true);
  assert.ok(snapped.x >= snapped.viewW / 2 - 0.01);
  assert.ok(snapped.y >= snapped.viewH / 2 - 0.01);
  assert.ok(snapped.x > 10);

  const cam = { ready: true, x: ARENA.w / 2, y: ARENA.h / 2, scale: snapped.scale };
  const eased = stepCamera(cam, {
    mode: "chase",
    width: 390,
    height: 320,
    targetX: ARENA.w / 2 + 60,
    targetY: ARENA.h / 2,
    follow: true,
    dt: 16,
  });
  assert.ok(eased.x > ARENA.w / 2);
  assert.ok(eased.x < ARENA.w / 2 + 60);
});

test("full-arena mode frames the whole field", () => {
  const width = 390;
  const height = 335;
  const frame = stepCamera({}, {
    mode: "full",
    width,
    height,
    targetX: 100,
    targetY: 100,
    follow: true,
    dt: 16,
  });
  assert.equal(frame.chase, false);
  assert.ok(Math.abs(frame.scale - fitScale(width, height)) < 1e-9);
  assert.ok(Math.abs(frame.x - ARENA.w / 2) < 1e-6);
  assert.ok(Math.abs(frame.y - ARENA.h / 2) < 1e-6);
});

test("the same camera inputs produce the same frame", () => {
  function run() {
    const cam = { ready: true, x: 500, y: 400, scale: 0.8 };
    return stepCamera(cam, {
      mode: "chase",
      width: 400,
      height: 300,
      targetX: 640,
      targetY: 420,
      follow: true,
      dt: 20,
    });
  }
  assert.deepEqual(run(), run());
});
