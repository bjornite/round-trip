import { ARENA, EFFECTS } from "/shared/constants.js";

const ATTACKS = new Set(["latency", "jitter", "loss", "throttle", "bloat", "ddos"]);

export function createWorld() {
  const trails = new Map();
  const heads = new Map();
  let state = null;

  function unpack(pts) {
    return pts.map(([n, x, y, b]) => ({ n, x, y, b }));
  }

  function apply(msg) {
    if (msg.full) trails.clear();
    for (const trail of msg.trails || []) trails.set(trail.id, unpack(trail.pts));
    for (const delta of msg.deltas || []) {
      const arr = trails.get(delta.id) || [];
      for (const pt of unpack(delta.pts)) {
        if (!arr.length || pt.n > arr[arr.length - 1].n) arr.push(pt);
      }
      trails.set(delta.id, arr);
    }
    const now = performance.now();
    const seen = new Set();
    for (const player of msg.players || []) {
      seen.add(player.id);
      const prev = heads.get(player.id);
      heads.set(player.id, {
        ...player,
        px: prev ? prev.x : player.x,
        py: prev ? prev.y : player.y,
        pa: prev ? prev.angle : player.angle,
        at: now,
      });
    }
    for (const id of heads.keys()) if (!seen.has(id)) heads.delete(id);
    state = msg;
  }

  return {
    apply,
    get state() {
      return state;
    },
    get trails() {
      return trails;
    },
    get heads() {
      return heads;
    },
  };
}

export function drawArena(ctx, world, width, height, dpr, opts = {}) {
  const state = world.state;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#07091A";
  ctx.fillRect(0, 0, width, height);
  const scale = Math.min(width / ARENA.w, height / ARENA.h);
  const ox = (width - ARENA.w * scale) / 2;
  const oy = (height - ARENA.h * scale) / 2;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  drawField(ctx);

  if (!state) {
    ctx.restore();
    return;
  }

  for (const [id, pts] of world.trails) {
    const head = world.heads.get(id);
    if (!head || !pts.length) continue;
    strokeTrail(ctx, pts, head.color, 11, "rgba(0,0,0,0.55)");
    strokeTrail(ctx, pts, head.color, 6.5, head.color);
  }

  const t = performance.now();
  for (const head of world.heads.values()) {
    if (head.waiting) continue;
    const live = sampleHead(head, t);
    const pts = world.trails.get(head.id);
    if (head.alive && head.drawing && pts?.length) {
      const last = pts[pts.length - 1];
      ctx.strokeStyle = head.color;
      ctx.lineWidth = 6.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(live.x, live.y);
      ctx.stroke();
    }
  }

  for (const pickup of state.pickups || []) drawPickup(ctx, pickup);

  for (const path of state.predictions || []) {
    ctx.save();
    ctx.strokeStyle = "rgba(244,246,255,0.7)";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    path.pts.forEach((pt, i) => (i ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1])));
    ctx.stroke();
    ctx.restore();
  }

  const showNames = opts.labels || scale > 0.48;
  for (const head of world.heads.values()) {
    if (head.waiting) continue;
    const live = sampleHead(head, t);
    if (!head.alive) {
      if (head.deathX == null) continue;
      drawCross(ctx, head.deathX, head.deathY, head.color);
      continue;
    }
    drawHead(ctx, live.x, live.y, live.angle, head, head.id === opts.meId);
    if (showNames && head.id !== opts.meId) {
      ctx.font = "600 20px sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(7,9,26,0.72)";
      const label = head.name;
      const tw = ctx.measureText(label).width;
      ctx.fillRect(live.x - tw / 2 - 6, live.y - 34, tw + 12, 22);
      ctx.fillStyle = "#F4F6FF";
      ctx.fillText(label, live.x, live.y - 18);
    }
  }

  ctx.restore();
  drawAnnounce(ctx, state, width, height);
}

function drawField(ctx) {
  ctx.save();
  ctx.strokeStyle = "rgba(91,104,255,0.16)";
  ctx.lineWidth = 1;
  ctx.strokeRect(8, 8, ARENA.w - 16, ARENA.h - 16);
  ctx.fillStyle = "rgba(139,150,255,0.16)";
  for (let x = 40; x < ARENA.w; x += 40) {
    for (let y = 40; y < ARENA.h; y += 40) {
      ctx.fillRect(x, y, 1.6, 1.6);
    }
  }
  ctx.strokeStyle = "rgba(228,193,106,0.85)";
  ctx.lineWidth = 2;
  const m = 18;
  const s = 28;
  corner(ctx, m, m, s, s);
  corner(ctx, ARENA.w - m, m, -s, s);
  corner(ctx, m, ARENA.h - m, s, -s);
  corner(ctx, ARENA.w - m, ARENA.h - m, -s, -s);
  ctx.restore();
}

function corner(ctx, x, y, dx, dy) {
  ctx.beginPath();
  ctx.moveTo(x + dx, y);
  ctx.lineTo(x, y);
  ctx.lineTo(x, y + dy);
  ctx.stroke();
}

function strokeTrail(ctx, pts, color, width, style) {
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  let open = false;
  for (const pt of pts) {
    if (pt.b || !open) {
      ctx.moveTo(pt.x, pt.y);
      open = true;
    } else {
      ctx.lineTo(pt.x, pt.y);
    }
  }
  ctx.stroke();
  void color;
}

function sampleHead(head, now) {
  const t = Math.min(1, (now - head.at) / 34);
  return {
    x: head.px + (head.x - head.px) * t,
    y: head.py + (head.y - head.py) * t,
    angle: lerpAngle(head.pa, head.angle, t),
  };
}

function lerpAngle(a, b, t) {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * t;
}

function drawHead(ctx, x, y, angle, player, mine) {
  const impaired = (player.effects || []).some((effect) => ATTACKS.has(effect.id));
  if (player.shield) {
    ctx.save();
    ctx.strokeStyle = "#E4C16A";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  if ((player.effects || []).some((effect) => effect.id === "firewall")) {
    ctx.strokeStyle = "#8B96FF";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = player.color;
  ctx.beginPath();
  ctx.arc(x, y, mine ? 8.5 : 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(7,9,26,0.65)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = player.color;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(angle) * 18, y + Math.sin(angle) * 18);
  ctx.stroke();
  if (impaired) {
    ctx.fillStyle = "#FF5C73";
    ctx.beginPath();
    ctx.arc(x + 8, y - 8, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawCross(ctx, x, y, color) {
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x - 7, y - 7);
  ctx.lineTo(x + 7, y + 7);
  ctx.moveTo(x + 7, y - 7);
  ctx.lineTo(x - 7, y + 7);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawPickup(ctx, pickup) {
  const spec = EFFECTS[pickup.kind];
  ctx.save();
  ctx.translate(pickup.x, pickup.y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = pickup.attack ? "rgba(255,92,115,0.18)" : "rgba(91,104,255,0.2)";
  ctx.strokeStyle = pickup.attack ? "#FF5C73" : "#A8B0FF";
  ctx.lineWidth = 2;
  ctx.fillRect(-11, -11, 22, 22);
  ctx.strokeRect(-11, -11, 22, 22);
  ctx.restore();
  ctx.font = "700 11px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#F4F6FF";
  ctx.fillText(spec?.short || "?", pickup.x, pickup.y);
  ctx.textBaseline = "alphabetic";
}

export function fillScores(list, rows, mode) {
  list.replaceChildren();
  const data = rows || [];
  if (!data.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = mode === "round" ? "Waiting for the start" : "No rounds yet";
    list.append(li);
    return;
  }
  for (const row of data) {
    const li = document.createElement("li");
    if (mode === "round" && row.alive === false) li.classList.add("dead");
    const rank = document.createElement("span");
    rank.textContent = String(row.rank);
    const dot = document.createElement("i");
    dot.className = "dot";
    dot.style.background = row.color || "transparent";
    const name = document.createElement("span");
    name.textContent = row.name;
    const pts = document.createElement("span");
    pts.className = "pts";
    if (mode === "round") pts.textContent = `${row.score} · Δ${row.deltaQ ?? 0}`;
    else pts.textContent = String(row.score);
    if (mode !== "round") li.title = `${row.wins} wins · ${row.kills} cuts`;
    li.append(rank, dot, name, pts);
    list.append(li);
  }
}

function drawAnnounce(ctx, state, width, height) {
  let text = "";
  if (state.countdown) text = String(state.countdown);
  else if (state.announce === "go") text = "GO";
  else if (state.phase === "ended" && state.winner) text = state.winner.name;
  else if (state.phase === "ended") text = "Nobody left";
  if (!text) return;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "700 92px sans-serif";
  ctx.fillStyle = "rgba(7,9,26,0.45)";
  ctx.fillText(text, width / 2 + 3, height / 2 + 4);
  ctx.fillStyle = state.phase === "ended" ? "#E4C16A" : "#F4F6FF";
  ctx.fillText(text, width / 2, height / 2);
  if (state.phase === "ended" && state.winner) {
    ctx.font = "600 18px sans-serif";
    ctx.fillStyle = "#C9D0FF";
    ctx.fillText("last route standing", width / 2, height / 2 + 58);
  }
  ctx.textBaseline = "alphabetic";
}
