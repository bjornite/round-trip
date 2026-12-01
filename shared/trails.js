/**
 * Apply one trail delta on the client. `from` is the oldest sequence number
 * still alive; anything older has expired and must stop rendering.
 */
export function appendTrail(points, incoming, from) {
  const next = points.slice();
  for (const pt of incoming) {
    if (!next.length || pt.n > next[next.length - 1].n) next.push(pt);
  }
  if (typeof from !== "number") return next;
  return next.filter((pt) => pt.n >= from);
}
