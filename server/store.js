import fs from "node:fs";
import path from "node:path";

function empty() {
  return { updatedAt: 0, players: {} };
}

export function createStore(file) {
  const data = load(file);

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }

  return {
    file,
    rows() {
      return Object.values(data.players).map((row) => ({ ...row }));
    },
    commit(results) {
      for (const row of results) {
        const key = row.name.trim().toLowerCase();
        const cur = data.players[key] || {
          name: row.name,
          score: 0,
          wins: 0,
          kills: 0,
        };
        cur.name = row.name;
        cur.score = Math.round((cur.score + row.score) * 10) / 10;
        cur.wins += row.win ? 1 : 0;
        cur.kills += row.kills || 0;
        data.players[key] = cur;
      }
      data.updatedAt = Date.now();
      save();
    },
    reset() {
      data.updatedAt = Date.now();
      data.players = {};
      save();
    },
  };
}

function load(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || !parsed.players) return empty();
    return parsed;
  } catch {
    return empty();
  }
}
