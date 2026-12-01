/**
 * Shared by the server, the browser, and the tests.
 *
 * Brand colours were read from cujo.com on 1 Dec 2026:
 *   primary blue  #0002BE  (inline CSS on the homepage)
 *   section blue  #0002C5
 *   logo ink      #253588  (cujo-logo-main.svg)
 *   theme blues   #27358A, #434593, #414695
 *   light wash    #EBEBFD, #E8E8FC, #E6E6F9
 * The marketing site is a light page with a deep royal blue, not teal.
 * The arena is a darkened field so fifteen trails stay readable on a projector.
 */

export const ARENA = Object.freeze({ w: 1600, h: 900 });

export const TICK_HZ = 30;

export const BASE_SPEED = 150;
export const BASE_TURN = 2.55;
export const HEAD_RADIUS = 6;
export const TRAIL_RADIUS = 5.5;
export const NECK_TICKS = 16;

export const SURVIVAL_PER_SEC = 10;
export const KILL_POINTS = 100;
export const WIN_BONUS = 250;
export const PICKUP_POINTS = 40;

export const LATENCY_MS = 300;
export const JITTER_MAX_MS = 220;
export const LOSS_P = 0.32;
export const THROTTLE_MUL = 0.62;
export const BLOAT_HOLD_MS = 450;
export const BLOAT_MAX_RAD = 2.3;
export const DDOS_LATENCY_MS = 100;
export const DDOS_LOSS = 0.12;
export const DDOS_SPEED = 0.88;
export const QOS_MUL = 1.42;
export const ROUTE_MUL = 1.7;
export const SPEED_MIN = 0.4;
export const SPEED_MAX = 1.85;
export const LATENCY_CAP_MS = 800;
export const LOSS_CAP = 0.7;

export const RECONNECT_GRACE_MS = 8000;
export const SLOT_HOLD_MS = 120000;
export const MAX_PLAYERS = 15;

/** Ticks of spawn invulnerability. At base speed that is 200px of travel. */
export const SPAWN_GRACE_TICKS = 40;
/**
 * Extra straight-line distance, past spawn protection, that every spawn must
 * keep clear of walls and of every other spawn's path.
 */
export const SPAWN_CLEARANCE_MARGIN = 120;
/** Minimum distance between two spawn points. */
export const SPAWN_SEPARATION = 150;
/** Minimum gap between the straight paths driven during that clearance. */
export const SPAWN_PATH_GAP = 28;

/**
 * Ink length in arena pixels. A worm starts short and grows as it survives
 * and as it picks packets up. Oldest ink expires and stops being lethal.
 * Tuned for 15 worms on 1600×900: the opening stays open, and a full 90s
 * life reaches the cap (one arena width). At 150px/s, 280px is just under
 * two seconds of ink. Growth is 15px per second survived, plus 90px per pickup.
 */
export const TRAIL_START_LEN = 280;
export const TRAIL_GROWTH_PER_SEC = 15;
export const TRAIL_PICKUP_BONUS = 90;
export const TRAIL_MAX_LEN = 1600;
export const TELEPORT_DIST = 180;
export const PREDICT_MS = 800;
export const PICKUP_RADIUS = 18;
export const MAX_PICKUPS = 5;
export const PICKUP_EVERY_MS = 2200;

export const PLAYER_COLORS = Object.freeze([
  "#00E5FF",
  "#FF3B5C",
  "#FFD23F",
  "#4CFF7A",
  "#B56BFF",
  "#FF7A1A",
  "#F4F6FF",
  "#FF4FD8",
  "#4C7DFF",
  "#FF9BB0",
  "#C8F542",
  "#FF5A3C",
  "#2BFFC6",
  "#E0B07A",
  "#D2B0FF",
]);

export const EFFECTS = Object.freeze({
  latency: {
    name: "Latency spike",
    short: "LAT",
    attack: true,
    ms: 5000,
    summary: "The victim's steering is delayed by an extra 300 ms.",
  },
  jitter: {
    name: "Jitter",
    short: "JIT",
    attack: true,
    ms: 5000,
    summary: "Each input waits a random 0–220 ms, and the heading wobbles.",
  },
  loss: {
    name: "Packet loss",
    short: "LOSS",
    attack: true,
    ms: 5000,
    summary: "About a third of steering packets are dropped, and some ticks go straight.",
  },
  throttle: {
    name: "Bandwidth throttle",
    short: "BW",
    attack: true,
    ms: 5000,
    summary: "The victim's speed drops to 62%.",
  },
  bloat: {
    name: "Bufferbloat",
    short: "BLO",
    attack: true,
    ms: 6000,
    summary: "Inputs queue for ~450 ms, then the stored turn hits in one burst.",
  },
  ddos: {
    name: "DDoS",
    short: "DDOS",
    attack: true,
    ms: 4500,
    summary: "Everyone else gets +100 ms, 12% loss, and 88% speed. You don't.",
  },
  qos: {
    name: "QoS fast lane",
    short: "QoS",
    attack: false,
    ms: 5000,
    summary: "Your speed rises to 142%.",
  },
  fec: {
    name: "FEC shield",
    short: "FEC",
    attack: false,
    ms: 0,
    summary: "Forward error correction. You survive the next crash, then the shield is spent.",
  },
  teleport: {
    name: "Anycast hop",
    short: "ANY",
    attack: false,
    ms: 0,
    summary: "You jump ahead along your heading to a clear spot. The hop leaves no trail.",
  },
  route: {
    name: "Route optimisation",
    short: "RTE",
    attack: false,
    ms: 6000,
    summary: "Your turn rate rises to 170% — tighter corners.",
  },
  firewall: {
    name: "Firewall",
    short: "FW",
    attack: false,
    ms: 6000,
    summary: "Incoming attacks are dropped for a few seconds.",
  },
  edge: {
    name: "Edge cache",
    short: "EDGE",
    attack: false,
    ms: 5000,
    summary: "For a few seconds you can see where the other curves are headed.",
  },
});

export const EFFECT_IDS = Object.freeze(Object.keys(EFFECTS));

export function nowFromTick(tick) {
  return Math.round((tick * 1000) / TICK_HZ);
}

/** Distance a straight, unimpaired worm travels during protection, plus the margin. */
export function spawnClearancePx() {
  return (BASE_SPEED * SPAWN_GRACE_TICKS) / TICK_HZ + SPAWN_CLEARANCE_MARGIN;
}
