import { ARENA } from "./constants.js";

/** World-unit width of a trail stroke. Matches the arena renderer. */
export const TRAIL_STROKE = 6.5;
/** Chase zoom aims for this many CSS pixels of trail on the phone. */
export const CHASE_TRAIL_PX = 6;
/** Don't zoom so far that the short side shows less of the arena than this. */
export const CHASE_MIN_VIEW = 200;

export function fitScale(width, height) {
  return Math.min(Math.max(1, width) / ARENA.w, Math.max(1, height) / ARENA.h);
}

export function chaseScale(width, height) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const readable = CHASE_TRAIL_PX / TRAIL_STROKE;
  const cap = Math.min(w, h) / CHASE_MIN_VIEW;
  return Math.min(Math.max(readable, fitScale(w, h)), Math.max(cap, readable * 0.72));
}

export function clampCamera(x, y, scale, width, height) {
  const viewW = Math.max(1, width) / scale;
  const viewH = Math.max(1, height) / scale;
  let cx = x;
  let cy = y;
  if (viewW >= ARENA.w) cx = ARENA.w / 2;
  else cx = clamp(cx, viewW / 2, ARENA.w - viewW / 2);
  if (viewH >= ARENA.h) cy = ARENA.h / 2;
  else cy = clamp(cy, viewH / 2, ARENA.h - viewH / 2);
  return { x: cx, y: cy, viewW, viewH };
}

/**
 * Ease the camera toward the worm (or the full arena) and keep the view
 * inside the field. Mutates `cam` ({ x, y, scale, ready }).
 */
export function stepCamera(cam, opts) {
  const width = Math.max(1, opts.width || 1);
  const height = Math.max(1, opts.height || 1);
  const follow = !!opts.follow && opts.mode !== "full";
  const targetScale = follow ? chaseScale(width, height) : fitScale(width, height);
  const tx = follow ? opts.targetX : ARENA.w / 2;
  const ty = follow ? opts.targetY : ARENA.h / 2;
  const dt = Number.isFinite(opts.dt) ? Math.max(0, Math.min(80, opts.dt)) : 16;
  if (!cam.ready || !Number.isFinite(cam.x) || !Number.isFinite(cam.scale)) {
    cam.x = tx;
    cam.y = ty;
    cam.scale = targetScale;
    cam.ready = true;
  } else {
    const jump = Math.hypot(tx - cam.x, ty - cam.y);
    if (jump > 280) {
      cam.x = tx;
      cam.y = ty;
      cam.scale = targetScale;
    } else {
      const k = 1 - Math.exp(-dt / 110);
      cam.x += (tx - cam.x) * k;
      cam.y += (ty - cam.y) * k;
      cam.scale += (targetScale - cam.scale) * k;
    }
  }
  const clamped = clampCamera(cam.x, cam.y, cam.scale, width, height);
  cam.x = clamped.x;
  cam.y = clamped.y;
  return {
    x: cam.x,
    y: cam.y,
    scale: cam.scale,
    viewW: clamped.viewW,
    viewH: clamped.viewH,
    chase: follow,
  };
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}
