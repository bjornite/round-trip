import { fitScale, TRAIL_STROKE } from "/shared/camera.js";
import { ARENA, EFFECTS } from "/shared/constants.js";
import { appendTrail } from "/shared/trails.js";

function effectSpec(id) {
  return EFFECTS[id] || null;
}

function effectKind(id) {
  const spec = effectSpec(id);
  if (!spec) return "buff";
  if (spec.joke) return "joke";
  if (spec.attack) return "debuff";
  return "buff";
}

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
      const prev = trails.get(delta.id) || [];
      trails.set(delta.id, appendTrail(prev, unpack(delta.pts), delta.from));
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

export function playerFocus(world, id, now) {
  if (!id || !world.heads) return null;
  const head = world.heads.get(id);
  if (!head || head.waiting) return null;
  if (!head.alive && !head.inRound) return null;
  const live = sampleHead(head, now);
  return { x: live.x, y: live.y, alive: !!head.alive };
}

export function drawArena(ctx, world, width, height, dpr, opts = {}) {
  const state = world.state;
  const now = performance.now();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#07091A";
  ctx.fillRect(0, 0, width, height);
  const view = opts.view;
  const scale = view?.scale ?? fitScale(width, height);
  const camX = view?.x ?? ARENA.w / 2;
  const camY = view?.y ?? ARENA.h / 2;
  const ox = width / 2 - camX * scale;
  const oy = height / 2 - camY * scale;
  const chase = !!view?.chase;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  drawField(ctx, chase || (view && scale > fitScale(width, height) * 1.12));

  if (!state) {
    ctx.restore();
    return;
  }

  for (const [id, pts] of world.trails) {
    const head = world.heads.get(id);
    if (!head || !pts.length) continue;
    strokeTrail(ctx, pts, head.color, 11, "rgba(0,0,0,0.55)");
    strokeTrail(ctx, pts, head.color, TRAIL_STROKE, head.color);
  }

  const t = performance.now();
  for (const head of world.heads.values()) {
    if (head.waiting) continue;
    const live = sampleHead(head, t);
    const pts = world.trails.get(head.id);
    if (head.alive && head.drawing && pts?.length) {
      const last = pts[pts.length - 1];
      ctx.strokeStyle = head.color;
      ctx.lineWidth = TRAIL_STROKE;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(live.x, live.y);
      ctx.stroke();
    }
  }

  for (const pickup of state.pickups || []) drawPickup(ctx, pickup, t);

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
    drawHead(ctx, live.x, live.y, live.angle, head, head.id === opts.meId, t);
    if (showNames && head.id !== opts.meId) {
      drawNameplate(ctx, live.x, live.y, head);
    }
  }

  ctx.restore();
  if (chase) {
    const mini = drawMinimap(ctx, world, width, height, { ...view, scale, x: camX, y: camY }, now, opts.meId);
    drawEdgeIndicators(ctx, world, width, height, { scale, x: camX, y: camY }, now, opts.meId, mini);
  }
  drawAnnounce(ctx, state, width, height);
}

function drawField(ctx, boldBorder) {
  ctx.save();
  ctx.strokeStyle = "rgba(91,104,255,0.16)";
  ctx.lineWidth = 1;
  ctx.strokeRect(8, 8, ARENA.w - 16, ARENA.h - 16);
  if (boldBorder) {
    ctx.strokeStyle = "rgba(198,206,255,0.95)";
    ctx.lineWidth = 8;
    ctx.strokeRect(0, 0, ARENA.w, ARENA.h);
  }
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

function activeIds(player) {
  const ids = (player.effects || []).map((effect) => effect.id);
  if (player.shield && !ids.includes("fec")) ids.push("fec");
  return ids;
}

function drawHead(ctx, x, y, angle, player, mine, now) {
  const ids = activeIds(player);
  const ghost = ids.includes("ghost");
  drawAura(ctx, x, y, ids, now || 0);
  if (player.shield) {
    ctx.save();
    ctx.strokeStyle = "#E4C16A";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(x, y, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  if (ids.includes("firewall")) {
    ctx.strokeStyle = "#8B96FF";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 20, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.55;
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
  ctx.restore();
}

function drawAura(ctx, x, y, ids, now) {
  const t = now / 1000;
  const debuff = ids.some((id) => effectKind(id) === "debuff");
  const buff = ids.some((id) => effectKind(id) === "buff");
  const joke = ids.some((id) => effectKind(id) === "joke");
  if (buff) paintGlow(ctx, x, y, "#5EE0A0", "#7AF0FF", t, 0);
  if (debuff) paintGlow(ctx, x, y, "#FF5C73", "#C86BFF", t, 1.7);
  if (joke) paintJokeSpark(ctx, x, y, t);
}

function paintGlow(ctx, x, y, a, b, t, phase) {
  const pulse = 0.55 + 0.45 * Math.sin(t * 6 + phase);
  const r = 18 + pulse * 7;
  ctx.save();
  const g = ctx.createRadialGradient(x, y, 4, x, y, r + 14);
  g.addColorStop(0, a);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalAlpha = 0.28 + 0.22 * pulse;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r + 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.95;
  ctx.strokeStyle = phase ? b : a;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, r, t * 2.2 + phase, t * 2.2 + phase + Math.PI * 1.35);
  ctx.stroke();
  for (let i = 0; i < 5; i++) {
    const ang = t * 3.1 + phase + i * ((Math.PI * 2) / 5);
    ctx.fillStyle = i % 2 ? a : b;
    ctx.beginPath();
    ctx.arc(x + Math.cos(ang) * (r + 1), y + Math.sin(ang) * (r + 1), 2.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function paintJokeSpark(ctx, x, y, t) {
  const pulse = 0.5 + 0.5 * Math.sin(t * 10);
  ctx.save();
  const g = ctx.createRadialGradient(x, y, 2, x, y, 28 + pulse * 10);
  g.addColorStop(0, "rgba(255, 246, 208, 0.95)");
  g.addColorStop(0.45, "rgba(228, 193, 106, 0.55)");
  g.addColorStop(1, "rgba(228, 193, 106, 0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#FFF6D0";
  ctx.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    const ang = t * 4 + i;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(ang) * 12, y + Math.sin(ang) * 12);
    ctx.lineTo(x + Math.cos(ang) * (22 + pulse * 8), y + Math.sin(ang) * (22 + pulse * 8));
    ctx.stroke();
  }
  ctx.restore();
}

function drawNameplate(ctx, x, y, player) {
  const badges = activeIds(player)
    .map((id) => ({ id, spec: effectSpec(id) }))
    .filter((row) => row.spec);
  ctx.font = "600 20px sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const nameW = ctx.measureText(player.name).width;
  ctx.font = "700 12px ui-monospace, monospace";
  const badgeW = badges.reduce((sum, row) => sum + ctx.measureText(row.spec.short).width + 12, 0);
  const gap = badges.length ? 6 : 0;
  const total = nameW + gap + badgeW;
  const left = x - total / 2;
  const top = y - 36;
  ctx.fillStyle = "rgba(7,9,26,0.78)";
  ctx.fillRect(left - 6, top, total + 12, 22);
  ctx.font = "600 20px sans-serif";
  ctx.fillStyle = "#F4F6FF";
  ctx.fillText(player.name, left, y - 19);
  let cursor = left + nameW + gap;
  ctx.font = "700 12px ui-monospace, monospace";
  ctx.textBaseline = "middle";
  for (const row of badges) {
    const w = ctx.measureText(row.spec.short).width + 8;
    const kind = effectKind(row.id);
    ctx.fillStyle = kind === "debuff" ? "rgba(200, 107, 255, 0.9)" : kind === "joke" ? "#E4C16A" : "rgba(94, 224, 160, 0.92)";
    ctx.fillRect(cursor, y - 32, w, 15);
    ctx.fillStyle = kind === "joke" ? "#1A1400" : "#07091A";
    ctx.textAlign = "center";
    ctx.fillText(row.spec.short, cursor + w / 2, y - 24);
    cursor += w + 4;
    ctx.textAlign = "left";
  }
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "center";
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

function pickupColor(pickup) {
  if (effectSpec(pickup.kind)?.joke) return "#E4C16A";
  return pickup.attack ? "#FF5C73" : "#5EE0A0";
}

function drawPickup(ctx, pickup, now) {
  const spec = effectSpec(pickup.kind);
  if (spec?.joke) {
    drawBandwidthPickup(ctx, pickup, now || 0);
    return;
  }
  const color = pickupColor(pickup);
  ctx.save();
  ctx.translate(pickup.x, pickup.y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = pickup.attack ? "rgba(255,92,115,0.18)" : "rgba(94,224,160,0.16)";
  ctx.strokeStyle = color;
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

function drawBandwidthPickup(ctx, pickup, now) {
  const t = now / 1000;
  const pulse = 0.5 + 0.5 * Math.sin(t * 8);
  ctx.save();
  ctx.translate(pickup.x, pickup.y);
  const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 42 + pulse * 16);
  glow.addColorStop(0, "rgba(255, 250, 220, 0.95)");
  glow.addColorStop(0.35, `rgba(228, 193, 106, ${0.55 + pulse * 0.35})`);
  glow.addColorStop(1, "rgba(228, 193, 106, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(t * 2.4);
  ctx.strokeStyle = "#FFF6D0";
  ctx.lineWidth = 3;
  ctx.strokeRect(-16, -16, 32, 32);
  ctx.rotate(-t * 4.2);
  ctx.strokeStyle = "#E4C16A";
  ctx.lineWidth = 2;
  ctx.strokeRect(-11, -11, 22, 22);
  ctx.restore();
  ctx.save();
  ctx.font = "800 15px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#1A1408";
  ctx.fillText("+1000 Mbps", pickup.x + 1, pickup.y + 1);
  ctx.fillStyle = "#FFF6D0";
  ctx.fillText("+1000 Mbps", pickup.x, pickup.y);
  ctx.restore();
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
    const fx = document.createElement("span");
    fx.className = "name-fx";
    if (mode === "round") {
      for (const effect of row.effects || []) {
        const id = effect.id || effect;
        const spec = effectSpec(id);
        if (!spec) continue;
        const pip = document.createElement("i");
        pip.className = `pip ${effectKind(id)}`;
        pip.textContent = spec.short;
        const from = effect.from && effect.from !== row.name ? ` from ${effect.from}` : "";
        pip.title = `${spec.name}${from}`;
        fx.append(pip);
      }
      if (fx.childElementCount) li.classList.add("has-fx");
    }
    const pts = document.createElement("span");
    pts.className = "pts";
    if (mode === "round") pts.textContent = `${row.score} · Δ${row.deltaQ ?? 0}`;
    else pts.textContent = String(row.score);
    if (mode !== "round") li.title = `${row.wins} wins · ${row.kills} cuts`;
    li.append(rank, dot, name, fx, pts);
    list.append(li);
  }
}

function minimapRect(width, height) {
  const mw = Math.max(96, Math.min(148, width * 0.3));
  const mh = mw * (ARENA.h / ARENA.w);
  return { x: 10, y: Math.max(10, height - mh - 10), w: mw, h: mh };
}

function drawMinimap(ctx, world, width, height, view, now, meId) {
  const box = minimapRect(width, height);
  const mx = (wx) => box.x + (wx / ARENA.w) * box.w;
  const my = (wy) => box.y + (wy / ARENA.h) * box.h;
  ctx.save();
  ctx.fillStyle = "rgba(7,9,26,0.86)";
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  for (const [id, pts] of world.trails) {
    const head = world.heads.get(id);
    if (!head || !pts.length) continue;
    ctx.strokeStyle = head.color;
    ctx.lineWidth = 1;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    let open = false;
    for (const pt of pts) {
      const x = mx(pt.x);
      const y = my(pt.y);
      if (pt.b || !open) {
        ctx.moveTo(x, y);
        open = true;
      } else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const viewW = width / view.scale;
  const viewH = height / view.scale;
  ctx.strokeStyle = "rgba(244,246,255,0.8)";
  ctx.lineWidth = 1;
  ctx.strokeRect(
    mx(view.x - viewW / 2),
    my(view.y - viewH / 2),
    (viewW / ARENA.w) * box.w,
    (viewH / ARENA.h) * box.h,
  );
  for (const pickup of world.state?.pickups || []) {
    ctx.fillStyle = pickupColor(pickup);
    ctx.fillRect(mx(pickup.x) - 1.6, my(pickup.y) - 1.6, 3.2, 3.2);
  }
  for (const head of world.heads.values()) {
    if (head.waiting) continue;
    const live = head.alive ? sampleHead(head, now) : { x: head.x, y: head.y };
    const ids = activeIds(head);
    const ring = ids.some((id) => effectKind(id) === "debuff")
      ? "#C86BFF"
      : ids.some((id) => effectKind(id) === "joke")
        ? "#E4C16A"
        : ids.length
          ? "#5EE0A0"
          : null;
    ctx.globalAlpha = head.alive ? 1 : 0.4;
    if (ring) {
      ctx.strokeStyle = ring;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx(live.x), my(live.y), head.id === meId ? 4.2 : 3.4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = head.color;
    ctx.beginPath();
    ctx.arc(mx(live.x), my(live.y), head.id === meId ? 2.5 : 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = "rgba(198,206,255,0.95)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
  ctx.restore();
  return box;
}

function drawEdgeIndicators(ctx, world, width, height, view, now, meId, mini) {
  const pad = 18;
  for (const head of world.heads.values()) {
    if (!head.alive || head.waiting || head.id === meId) continue;
    const live = sampleHead(head, now);
    markOffscreen(ctx, width, height, view, live.x, live.y, head.color, "worm", pad, mini);
  }
  for (const pickup of world.state?.pickups || []) {
    markOffscreen(
      ctx,
      width,
      height,
      view,
      pickup.x,
      pickup.y,
      pickupColor(pickup),
      "packet",
      pad,
      mini,
    );
  }
}

function markOffscreen(ctx, width, height, view, wx, wy, color, kind, pad, mini) {
  const sx = width / 2 + (wx - view.x) * view.scale;
  const sy = height / 2 + (wy - view.y) * view.scale;
  if (sx >= pad && sx <= width - pad && sy >= pad && sy <= height - pad) return;
  const edge = edgePoint(width, height, sx, sy, pad);
  if (mini && edge.x >= mini.x - 6 && edge.x <= mini.x + mini.w + 6 && edge.y >= mini.y - 6 && edge.y <= mini.y + mini.h + 6) {
    return;
  }
  ctx.save();
  ctx.translate(edge.x, edge.y);
  ctx.rotate(edge.angle);
  ctx.fillStyle = color;
  ctx.strokeStyle = "rgba(7,9,26,0.9)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (kind === "packet") {
    ctx.moveTo(8, 0);
    ctx.lineTo(0, 4.5);
    ctx.lineTo(-6, 0);
    ctx.lineTo(0, -4.5);
  } else {
    ctx.moveTo(9, 0);
    ctx.lineTo(-5, 4.5);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-5, -4.5);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function edgePoint(width, height, sx, sy, pad) {
  const hx = width / 2;
  const hy = height / 2;
  const rx = sx - hx;
  const ry = sy - hy;
  if (rx === 0 && ry === 0) return { x: hx, y: pad, angle: -Math.PI / 2 };
  const tx = rx !== 0 ? ((rx > 0 ? width - pad - hx : pad - hx) / rx) : Infinity;
  const ty = ry !== 0 ? ((ry > 0 ? height - pad - hy : pad - hy) / ry) : Infinity;
  const t = Math.min(tx > 0 ? tx : Infinity, ty > 0 ? ty : Infinity);
  const used = Number.isFinite(t) ? Math.min(1, t) : 1;
  return { x: hx + rx * used, y: hy + ry * used, angle: Math.atan2(ry, rx) };
}

function drawAnnounce(ctx, state, width, height) {
  let text = "";
  let sub = "";
  if (state.countdown) {
    text = String(state.countdown);
    if (state.phase === "arming") {
      sub = state.arming?.name ? `${state.arming.name} started this` : "Get ready";
    }
  } else if (state.announce === "go") text = "GO";
  else if (state.phase === "ended" && state.winner) text = state.winner.name;
  else if (state.phase === "ended") text = "Nobody left";
  if (!text) return;
  const size = Math.max(42, Math.min(92, Math.min(width, height) * 0.22));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${size}px sans-serif`;
  ctx.fillStyle = "rgba(7,9,26,0.45)";
  ctx.fillText(text, width / 2 + 3, height / 2 + 4);
  ctx.fillStyle = state.phase === "ended" ? "#E4C16A" : "#F4F6FF";
  ctx.fillText(text, width / 2, height / 2);
  if (sub) {
    ctx.font = `600 ${Math.max(14, Math.round(size * 0.28))}px sans-serif`;
    ctx.fillStyle = "#C9D0FF";
    ctx.fillText(sub, width / 2, height / 2 + size * 0.62);
  } else if (state.phase === "ended" && state.winner) {
    ctx.font = "600 18px sans-serif";
    ctx.fillStyle = "#C9D0FF";
    ctx.fillText("last route standing", width / 2, height / 2 + 58);
  }
  ctx.textBaseline = "alphabetic";
}
