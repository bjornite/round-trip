import { TICK_HZ } from "../shared/constants.js";
import { hudStats } from "./effects.js";
import { eventText, predictionsFor, publicPlayer } from "./sim.js";

function pack(pt) {
  return [pt.n, Math.round(pt.x), Math.round(pt.y), pt.b ? 1 : 0];
}

export function takeEvents(game) {
  return game.events.splice(0, game.events.length).map(eventText).filter(Boolean);
}

export function frameFor(game, client) {
  const periodic = game.tick > 0 && game.tick % (TICK_HZ * 5) === 0;
  const full = client.needsFull || client.epoch !== game.epoch || periodic;
  const trails = [];
  const deltas = [];
  for (const player of game.players) {
    const pts = player.render;
    if (full) {
      trails.push({ id: player.id, pts: pts.map(pack) });
    } else {
      const sent = client.sent.get(player.id) || 0;
      const fresh = [];
      for (const pt of pts) if (pt.n > sent) fresh.push(pack(pt));
      if (fresh.length) {
        deltas.push({
          id: player.id,
          pts: fresh,
          from: pts[0].n,
        });
      }
    }
    client.sent.set(player.id, pts.length ? pts[pts.length - 1].n : 0);
  }
  client.epoch = game.epoch;
  client.needsFull = false;
  return { full, trails, deltas, events: [] };
}

export function peekFull(game) {
  return {
    full: true,
    trails: game.players.map((player) => ({ id: player.id, pts: player.render.map(pack) })),
    deltas: [],
    events: [],
  };
}

export function roundBoard(game) {
  const rows = game.players
    .filter((p) => p.inRound)
    .map((p) => {
      const view = publicPlayer(p, game);
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        score: Math.round(p.roundScore),
        kills: p.roundKills,
        alive: p.alive,
        deltaQ: view.deltaQ,
        effects: view.effects,
        shield: view.shield,
      };
    });
  rows.sort((a, b) => b.score - a.score || b.kills - a.kills || a.name.localeCompare(b.name));
  return rows.map((row, index) => ({ rank: index + 1, ...row }));
}

export function sessionBoard(store, game) {
  const map = new Map();
  for (const row of store.rows()) {
    map.set(row.name.trim().toLowerCase(), {
      name: row.name,
      banked: row.score,
      wins: row.wins,
      kills: row.kills,
    });
  }
  for (const player of game.players) {
    const key = player.name.trim().toLowerCase();
    if (!map.has(key)) {
      map.set(key, { name: player.name, banked: 0, wins: 0, kills: 0 });
    } else {
      map.get(key).name = player.name;
    }
  }
  const rows = [...map.values()].map((row) => {
    const mine = game.players.filter((p) => p.name.trim().toLowerCase() === row.name.trim().toLowerCase());
    const extraScore = game.roundLocked ? 0 : mine.reduce((sum, p) => sum + p.roundScore, 0);
    const extraKills = game.roundLocked ? 0 : mine.reduce((sum, p) => sum + p.roundKills, 0);
    return {
      name: row.name,
      score: Math.round(row.banked + extraScore),
      wins: row.wins,
      kills: row.kills + extraKills,
    };
  });
  rows.sort((a, b) => b.score - a.score || b.kills - a.kills || a.name.localeCompare(b.name));
  return rows.map((row, index) => ({ rank: index + 1, ...row }));
}

export function buildState(game, store, viewer, frame) {
  const round = roundBoard(game);
  const session = sessionBoard(store, game);
  const countdown = game.phase === "arming"
    ? Math.max(1, Math.ceil(game.readyLeft / TICK_HZ))
    : game.phase === "countdown"
      ? Math.max(1, Math.ceil(game.countdownLeft / TICK_HZ))
      : null;
  const winner = game.winnerId ? game.players.find((p) => p.id === game.winnerId) : null;
  const alive = game.players.filter((p) => p.alive).length;
  let hud = null;
  if (viewer) {
    const sessionRow = session.find((row) => row.name.trim().toLowerCase() === viewer.name.trim().toLowerCase());
    const roundRow = round.find((row) => row.id === viewer.id);
    hud = {
      ...hudStats(viewer, game.nowMs),
      name: viewer.name,
      color: viewer.color,
      alive: viewer.alive,
      waiting: viewer.waiting,
      roundScore: Math.round(viewer.roundScore),
      sessionScore: sessionRow ? sessionRow.score : Math.round(viewer.roundScore),
      roundRank: roundRow ? roundRow.rank : null,
      sessionRank: sessionRow ? sessionRow.rank : null,
      kills: viewer.roundKills,
    };
  }
  return {
    type: "state",
    tick: game.tick,
    phase: game.phase,
    round: game.round,
    countdown,
    arming: game.phase === "arming" ? { id: game.readyById, name: game.readyByName } : null,
    announce: game.announceTicks > 0 ? "go" : null,
    roundLeftMs:
      game.phase === "playing"
        ? Math.max(0, game.roundLimitMs - (game.nowMs - game.roundStartMs))
        : null,
    endLeftMs: game.phase === "ended" ? Math.round((game.endLeft * 1000) / TICK_HZ) : null,
    winner: winner ? { id: winner.id, name: winner.name, color: winner.color } : null,
    endReason: game.endReason,
    full: frame.full,
    trails: frame.trails,
    deltas: frame.deltas,
    events: frame.events,
    players: game.players.map((player) => publicPlayer(player, game)),
    pickups: game.pickups.map((pickup) => ({
      id: pickup.id,
      x: Math.round(pickup.x),
      y: Math.round(pickup.y),
      kind: pickup.kind,
      attack: pickup.attack,
    })),
    roundBoard: round,
    leaderboard: session,
    alive,
    capacity: 15,
    hud,
    predictions: predictionsFor(game, viewer),
  };
}
