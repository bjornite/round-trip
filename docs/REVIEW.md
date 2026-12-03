# Round Trip — party review

> **Addressed since this review:** C1 (phone chase camera, minimap, edge marks, one-tap full-arena toggle remembered on the phone, landscape HUD no longer stacked into the short side), C2 (spawns sit in two outward-facing columns so a straight opening misses both the walls and the other worms), and Bjørn's camera toggle. Trails now start at a limited length and grow through the round. The findings below are the original review.

Review of `main` as of this writing (the soundtrack work was left alone). No application code was changed. `npm test` is 23/23 after `npm install` (Node v22.23.4). The first run in this environment failed only because `ws` was not installed yet. Probes below were throwaway scripts outside the repo. Each finding is marked **Verified** or **Suspected**.

Counts: 3 critical, 6 high, 10 medium, 3 low, 2 nits.

## Top 5 before the party

1. **Phones cannot see the arena.** A 1600×900 field scaled to fit is a 1.3–1.6px trail on a phone. Landscape is worse, because the layout still stacks the HUD into the short side. The projector is fine (~6.3px).
2. **The round opens by driving most idle players through the wall.** Spawn invulnerability lasts longer than the distance to the wall. With no finger down, 7–13 of 15 players die to the wall on the tick protection ends (10 seeds, always at 4.333s).
3. **A Wi-Fi blip loses the seat immediately, and the ink stays lethal and invisible.** The next joiner takes a disconnected player at once. The README's two-minute hold is only applied in the lobby. The original phone is told the arena is full. Their trail still kills, and nobody is credited.
4. **The host PIN is a 4-digit value with no limit on guesses.** A pipelined localhost client landed 800 wrong guesses in 15ms (about 53,000/s). The space of 9000 PINs is a fraction of a second at that rate. The PIN is printed in the server log and sent in cleartext on the WebSocket. One success can wipe tonight's scores.
5. **When two curves meet on the same tick, join order decides who dies.** The same crossing, with the players added in the other order, crowns the other player, with the kill and the round. Early joiners win every mutual brush.

Close behind those: a locked or backgrounded phone keeps its last steer until the TCP socket actually closes (there is no wake lock and no idle timeout), and 15 players plus the screen and the host are a steady **29 Mbps** out of the laptop. The simulation itself is cheap and holds 30 Hz.

## What the game has to guarantee

From the README and from what a player or the host can see:

- The server owns position, ink, gaps, collisions, packets, and score. A phone sends only a steer of left, straight, or right.
- Touching a trail or the wall is out. Your own recent neck is safe. A gap is the way through your own ink. Crashing into yourself or the wall pays nobody. Dying on someone else's trail pays them 100. Last alive, or the player ahead at 90s, gets 250. Survival is 10 per second. A pickup is 40.
- Effects last the stated time, a second copy refreshes the timer, and speed, delay, and loss stack into the published caps.
- Tonight's board survives a restart via `data/leaderboard.json`.
- You reclaim your seat from the same browser, including mid-round inside 8 seconds. A new arrival during a round waits. The arena holds 15. A lobby absence of two minutes frees a seat.
- One slow phone must not freeze the others. Impairment is server-side, so a client cannot invent a position or a score.

## Findings

### Critical

#### C1. The phone draws the whole arena at hairline size

**Where:** `public/render.js:62`, `public/styles.css:345`, `public/index.html:5`
**Status:** Verified (Chrome headless, the real CSS, device viewports).
**Why:** `drawArena` fits all of 1600×900 in the canvas. Below 860px the HUD, the round list, and the pads stack above and below that canvas, so a landscape phone gives the arena its minimum 180px of height. `maximum-scale=1` also removes pinch-zoom, which is the only gesture that would make a hairline trail visible.
**Evidence:** Canvas scale and the drawn stroke (`6.5 × scale`) and head (`7.5 × scale`):

| Viewport | Arena (CSS px) | Scale | Trail | Head | 30px gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| iPhone 14 portrait 390×844 | 390×335 | 0.244 | 1.58 | 1.83 | 7.3 |
| same, 15-row scoreboard | 390×322 | 0.244 | 1.58 | 1.83 | 7.3 |
| iPhone 14 landscape 844×390 | 844×180 | 0.200 | 1.30 | 1.50 | 6.0 |
| iPhone SE portrait 375×667 | 375×226 | 0.234 | 1.52 | 1.76 | 7.0 |
| Pixel-width Android 360×800 | 360×298 | 0.225 | 1.46 | 1.69 | 6.8 |
| iPhone 14 Pro Max landscape 932×430 | 592×280 | 0.311 | 2.02 | 2.33 | 9.3 |
| iPad portrait 768×1024 | 768×515 | 0.480 | 3.12 | 3.60 | 14.4 |
| Projector 1920×1080 (`/screen`) | 1580×872 | 0.969 | 6.30 | 7.27 | 29.1 |

Portrait is width-bound, so fifteen scoreboard rows barely change it. Landscape under 860px wide is stuck at the 180px row minimum and is worse than portrait. Names are drawn on the play canvas only when the canvas is wider than 700px (`public/play.js:308`), so a phone in portrait has colour alone to tell fifteen worms apart. Chrome does not apply the iOS safe-area inset; a real iPhone is a little smaller than this. The portrait and landscape screenshots show the HUD and the pads owning the screen, with the arena as a dark band whose only marks are snowflakes — the same visual weight as a 1.6px trail. The projector band is a normal Achtung field.

A full-bleed landscape layout, which this CSS does not implement, still does not get there. On an iPhone 14 that is `min(844/1600, 390/900) = 0.433` if the arena really owns the screen (trail 2.8px), and about 0.30 / 2.0px once a 40px header, 58px pads, and a home indicator are subtracted. That figure is calculated, not measured.

**Fix:** Make the phone default a chase camera on your own head, with a minimap and edge marks for off-screen worms and packets, and keep a one-tap return to the full arena. Leave `/screen` and `/host` on the full arena. Separately, stop stacking the HUD into the short side of a landscape phone (the 860px breakpoint is wider than an iPhone 14 held sideways). Bjørn's toggle and the two round modes are the design around this; they are written up under Improvement ideas. Do not rely on forced landscape alone.

#### C2. Spawn protection drives idle players out through the wall

**Where:** `server/sim.js:182`, `server/sim.js:234`, `server/sim.js:327`
**Status:** Verified.
**Why:** Spawns sit in a 110px margin. Protection is 40 ticks, which is 200px of travel at base speed, and collision is skipped the whole time. A player who is not holding a turn goes straight. If that heading meets a wall, they spend the end of the grace period already outside the arena and die on the first vulnerable tick. The countdown is three seconds of not moving, so the heading is a surprise.
**Evidence:** Ten seeds, 15 players, no input. The first death is at 4333ms in every seed (3s countdown + 40 ticks). Wall deaths were 11, 11, 9, 8, 13, 7, 11, 9, 11, 8, and the rest of the non-survivors died to trails. Rounds ended between 6.8s and 8.7s. A single player placed 110px off the right wall, facing right, died on tick 40 at x=1690 (the arena ends at 1600). Holding left from the countdown avoids the wall (0 wall deaths in 8 seeds) and instead closes a circle into your own ink at 6.133s in every one of those seeds. So a thumb already down is a different, later death, and a thumb not down is a wall.
**Fix:** Aim each spawn at the centre, with a small random offset, and stop the body at the inner margin during grace instead of letting it leave the field. Shortening grace to under 110px of travel (about 18 ticks) also works. Tell the room, on the countdown, that a held direction is already queued.

#### C3. A disconnected seat is given away at once, and the ink becomes an invisible wall

**Where:** `server/index.js:144`, `server/sim.js:380`, `server/snapshot.js:18`
**Status:** Verified.
**Why:** The join path, once 15 seats are taken, drops the disconnected player with the oldest `disconnectedAt`. It does not consult `SLOT_HOLD_MS` (120s). That constant is only used by `evictIdle`, and `evictIdle` runs only in the lobby. Removing the player object drops their `render` points, which is all the snapshot walks. `game.trail` and the collision grid are left in place, so the ink still kills and `trailHit` cannot find an owner to pay.
**Evidence:** Fifteen connected players; one socket closed; about 150ms later a new token joined and was welcomed as a player (`p16`, name Thief). The original token then received "The arena is full (15). You're watching until a seat frees." The victim had 30 trail points at the close and 36 orphan points afterwards (they kept painting during grace until the seat was taken). `trailHit` on one of those points returned owner `p1` with that id no longer in the roster. A second probe in which everyone was still connected correctly refused the 16th and put them on spectate. Rejoin with the same token inside the grace window does work when nobody has taken the seat: same id, still alive, steer worked again after a 1s drop.
**Fix:** Do not hand a seat to a new token until `SLOT_HOLD_MS` has elapsed, including mid-round. If a body is removed anyway, delete or reassign its trail and grid points in the same turn and bump `epoch` so clients drop the ghost. The two-minute rule in the README should be the rule in `join`.

### High

#### H1. The same crossing kills whoever joined later

**Where:** `server/sim.js:312`
**Status:** Verified.
**Why:** Each tick moves, paints, and collides one player before the next. A head dies against a point that already exists. When two heads are close enough that each would hit the point the other just painted, only the one processed second can see that point.
**Evidence:** A at (390, 400) heading east, B at (400, 390) heading south. Added as A then B: after one tick B is dead, A has the kill and the round. Added as B then A: A is dead, B has the kill and the round. Positions after that tick were (395, 400) and (400, 395); the painted point is about 7px from the other head, inside the hit radius of 10. A true mutual kill on ink that was already there does pay both (100 each) and crowns nobody. That path is fair. The crossing path is not.
**Fix:** Move and paint every living player, then resolve hits. If both would die, kill both and pay both, which is the rule you already use for pre-existing ink. Do not let array order be a tie-break.

#### H2. A tied round is awarded to whoever joined first

**Where:** `server/sim.js:789`, `server/snapshot.js:56`
**Status:** Verified.
**Why:** `leaderOf` keeps the first player whose score is strictly greater. The on-screen board sorts by rounded score, then kills, then name. Equal survival is the normal case when a 90s clock expires, because everyone who lived the same number of ticks has the same survival total.
**Evidence:** Ada joined before Bea. Both were on 150 with Bea holding the only kill. After a 1s round both were on 160 before the bonus. Ada was crowned and finished on 410 (160+250); Bea stayed on 160. The board's kill rule would have ranked Bea first at the moment of the decision. A pure survival tie between Zed (joined first) and Amy gave the round to Zed; Amy's final score was exactly 10, the one second of survival, and Zed's was 260.
**Fix:** Use the same ordering as the board: score, then kills, then name. Apply it before adding the win bonus, and show the tie on the projector for a beat so the room can see why.

#### H3. The host PIN does not hold up for a round

**Where:** `server/index.js:115`, `server/index.js:311`, `server/index.js:356`, `public/host.js:6`, `public/screen.js:12`
**Status:** Verified.
**Why:** The PIN is four digits from `Math.random`. Any socket can send `admin` with a guess, with no delay, lockout, or prior join. The comparison is constant-time for equal lengths, which does not matter when the client can try the whole space. The winning message is a WebSocket text frame on cleartext HTTP. The process prints the PIN on startup. `/screen?pin=` puts it in the address bar, and the host page copies a query PIN into `sessionStorage`. `reset` is a single message; the second tap exists only in the browser.
**Evidence:** 800 wrong PINs were all rejected, and the 800th error arrived 15ms after the burst started (about 53,200 guesses/s on localhost). At that rate the 9000 values take 0.17s. A phone on Wi-Fi will be slower than localhost; there is still no server-side backoff, so the limit is how fast the guest can write frames. The correct PIN with nobody in the room returned `admin-ok` and left the phase in the lobby. The same ack is sent when `start` is ignored because a round is already running. Ten `drop` messages with the PIN created 40 packets. `spawnBurst` does not check `MAX_PICKUPS` (`server/sim.js:775`); twenty bursts created 80.
**Fix:** Generate a long PIN with `crypto.randomBytes` (or a short dictionary phrase), and require `HOST_PIN` when you bind a public host. Limit admin failures per socket and per IP, and drop the socket after a handful. Stop logging the PIN. Ignore `?pin=` on `/screen`. Send the PIN once, then keep a host capability on that socket. Make `reset` a distinct server-side confirm. Cap packets on the field, including host drops.

#### H4. A silent or sleeping phone keeps turning until the socket dies

**Where:** `server/sim.js:420`, `public/play.js:34`, `public/play.js:111`
**Status:** Verified for the server rule. The exact moment iOS closes the socket is Suspected.
**Why:** There is no "no input for N ms" rule. The last accepted steer is reapplied every tick. `RECONNECT_GRACE_MS` starts in `disconnectPlayer`, which runs from the WebSocket `close` event. Nothing in the client calls the Wake Lock API or listens for `visibilitychange`. A locked phone whose TCP session is still up is still playing.
**Evidence:** A connected player given a single straight steer, then silence, was still on that heading after 8s and died by reaching the far wall (x=1595), not by a timeout. A connected player given a single left steer was still turning after 20s (heading 6.2 rad) until the circle hit ink. The existing unit test does remove a player whose socket is closed, after 8s of grace. Three players disconnected together: the one who had not crashed yet was crowned at 7.4s, while `connected` was false. So a phone in a pocket can still take the 250.
**Fix:** On `visibilitychange` to hidden, send steer 0 and keep sending it. Request a screen wake lock from the Join button, and release it when the round is over. On the server, if a connected player sends nothing for a second or two, decay the steer to 0. Do not count a disconnected body as the winner; let them keep dying and blocking until grace runs out.

#### H5. Fifteen phones are a small CPU problem and a real Wi-Fi problem

**Where:** `server/snapshot.js:14`, `server/index.js:221`
**Status:** Verified on this 4-core VM. How an office access point behaves is Suspected.
**Why:** Every client gets a full state about 30 times a second: every player, both boards, the HUD, and either a trail delta or a full trail. A full trail is forced every 5s and on every carve. `step()` itself is tiny. The bytes are not.
**Evidence:** Live sockets in-process with the server (so the event-loop numbers are a little pessimistic):

| Run | Per client | Aggregate | State gap p50 / p95 / max | Tick rate | Largest frame |
| --- | ---: | ---: | --- | ---: | ---: |
| 15 players + 2 spectators, 20s | 211 KB/s play, 203 KB/s spectate | 28.6 Mbps | 32 / 37 / 38 ms | 30.05 Hz | 27 KB |
| 15 players + 15 spectators, 15s | 208 KB/s play, 199 KB/s spectate | 48.8 Mbps | 32 / 37 / 39 ms | 30.00 Hz | 7 KB |
| 15 players, one input flood, 6s | 206 KB/s | 26.2 Mbps | 32 / 37 / 38 ms | 30.00 Hz | 7 KB |

Isolated `step()` on an empty round was 0.005ms median and 0.023ms max. Against a grid of 19,572 points it stayed under 0.053ms, because a hit only inspects the nine nearby cells. Event-loop delay during the 17-client run was 10ms median and 14ms max, and the delivered tick did not slip. A synthetic end-of-round trail (15 players × 2,700 points) serialises to **682 KB**. Stringifying that frame for 15 clients took **31ms**, which spends a whole tick. The live bot rounds never got there: players die in well under 90s, and the biggest live frame was 27KB. A careful human round that actually lasts will send the large keyframe. One of those, times 17 clients, is about 12MB in a single burst.
**Fix:** Build the shared part of the state once per tick and send it to every socket. Keyframe on a byte budget, or keyframe one player per tick, instead of every trail on the same tick. The steady 7KB envelope is mostly the repeated player and board objects; those can be deltas too. For the party itself, put the laptop on 5 GHz, close other Wi-Fi use, and expect a 2.4 GHz uplink to struggle at a continuous 29 Mbps.

#### H6. The join URL is whatever host you happened to open, and guest Wi-Fi may not deliver it

**Where:** `server/index.js:322`, `server/index.js:410`, `public/screen.js:30`
**Status:** The localhost QR is Verified. Client isolation and a wrong NIC were not reproduced here (this VM has one external IPv4).
**Why:** `/qr.svg` and `/api/join` use the request's `Host` (or `X-Forwarded-Host`). Open the projector via `localhost` and every phone is sent to itself. The startup banner does list every external IPv4, but the Screen and Host lines use `lan[0]`. Node does not promise an order for `os.networkInterfaces()`, so a Docker bridge or a VPN can be the address printed in the big type. Nothing in the app can punch through AP client isolation.
**Evidence:** A headless load of `/screen` via `127.0.0.1` rendered the join line `http://127.0.0.1:37055/` under the QR. Path traversal (`/../package.json`, `/%2e%2e/package.json`, `/server/index.js`) returned 404. This machine's only external NIC was `enp0s3`, so the "first address is wrong" case did not occur.
**Fix:** On `/screen`, if the host is localhost, loopback, or a link-local address, replace the QR with a plain warning and the list of LAN URLs. Print every NIC at the same size and say which one you expect phones to use. Before guests arrive, join one phone; if it cannot open the page, move the laptop onto a phone hotspot, which the README already describes. Treat that as a rehearsal, not a fallback you discover at 7pm.

### Medium

#### M1. A short gap is sealed shut while you are throttled

**Where:** `server/sim.js:464`, `shared/constants.js:33`
**Status:** Verified.
**Why:** Gaps last 6–11 ticks, not a fixed distance. The hit test reaches 10px from a trail sample, so the two ends of a gap need to be more than about 20px apart before a centre-line crossing lives. At base speed a 6-tick gap is 30px. At 62% speed it is 18.6px.
**Evidence:** Generated throttle gaps included 18.6px. A vertical crossing of a constructed gap died at 12, 16, and 18px and lived at 20, 22, 24, 30, 36, and 48px. Base-speed generated gaps in the same probe were 30px and up. The unit test named "a gap does not" (`test/collision.test.js:36`) never builds a gap: it samples empty space between painted points and then expects a hit on the ink.
**Fix:** Give the gap a minimum length in pixels (about 28 at the current hit radius), or lengthen the gap while speed is reduced. Add a test that drives a throttled body through a generated gap.

#### M2. Jitter can apply an older steer after a newer one

**Where:** `server/sim.js:411`
**Status:** Verified.
**Why:** Each input gets its own ready time. The tick applies the newest input that is already ready and leaves later-ready inputs in the queue. When a delayed older input comes due, it overwrites the steer the player has already moved on. Steer is a level (held left, held right, straight), so an old level is a swerve back.
**Evidence:** With jitter, seq 1 (left) was ready at 220ms and seq 2 (right) was ready at 0. From 33ms to 200ms the body turned right. At 233ms seq 1 was applied and the heading reversed (0.306 rad down to 0.203). A constant latency spike does not reorder, because every input waits the same 300ms. The client sends a fresh sample about every 90ms (`public/play.js:272`), so this will happen in ordinary play while jitter is up.
**Fix:** Once a steer has been applied, drop queued inputs with an earlier receive time. Do this by receive time rather than by `seq`: a reloaded page starts `seq` again at 0, and `appliedSeq` is not cleared on reconnect.

#### M3. A burst of inputs dumps bufferbloat early

**Where:** `server/sim.js:401`
**Status:** Verified. It needs a client that can send 12 steers in one tick; the stock page does not.
**Why:** Bufferbloat is supposed to hold the stick for about 450ms and then add up to 2.3 rad. The flush also runs when 12 held inputs have piled up. Inputs that arrive between ticks count.
**Evidence:** Twelve right-steers queued in one moment, then one `step`. The queue was empty and the heading changed by 0.084 rad, which is `BASE_TURN × (33ms / 1000)`. The intended whip at 450ms is about 1.15 rad. The honest client sends on a 50ms timer, so this is a console or a modified page, not a thumb.
**Fix:** Flush only when the oldest held input is 450ms old. Keep the angle cap.

#### M4. A failed or corrupt score file drops the round or the night

**Where:** `server/store.js:23`, `server/store.js:49`, `server/index.js:240`
**Status:** Verified.
**Why:** `commit` adds into the in-memory board and then writes `leaderboard.json.tmp` and renames it. The write is synchronous on the game loop, and the loop does not catch a throw from `commit`. A throw therefore kills the process. Because the memory was already updated, a later retry of the same `pendingCommit` would add the round twice. A file that does not parse as JSON is treated as an empty night.
**Evidence:** `chmod 555` on the data directory, then a round ended. The process died with `EACCES` opening `leaderboard.json.tmp`, stack `store.js:14` → `store.js:39` → `index.js:241`. A direct `commit` after the directory was made read-only left memory at score 60 and the file at score 10. Loading a file whose contents were `{` returned no rows. The rename-over-a-temp-file is sound on Linux when the write succeeds. A Windows rename that fails because the destination is open is Suspected; it was not run here.
**Fix:** Write to the temp file, and only then mutate a copy and rename. On any error, log it, keep the old memory, leave `pendingCommit` set, and keep the loop running. If the JSON on disk will not parse, keep the previous good file instead of starting from empty.

#### M5. Tonight's points follow the name, the seat follows the token

**Where:** `server/store.js:25`, `server/index.js:291`
**Status:** Verified.
**Why:** Two browsers are the same person only when the token in `localStorage` matches. The score file keys on `name.toLowerCase()`. `uniqueName` stops two live players sharing a name, case-insensitively. Once the first player is gone, the name can be taken and the points come with it.
**Evidence:** A store commit of Sam for 100 and a win, then `sam` for 40, produced one row: name `sam`, score 140, one win. Live joins of "Sam" and "sam" were correctly split into `Sam` and `sam 2` while both were in the room.
**Fix:** Key the night on the token, and show the current name as a label. Keep the name unique for the projector, and do not add a new human's round onto a token they do not hold.

#### M6. Two tabs with the same token take the seat from each other forever

**Where:** `server/index.js:171`, `public/play.js:111`
**Status:** Verified.
**Why:** A second join with the same token closes the first socket with code 4000 and reason `replaced`. The page's `close` handler always opens a new socket 700ms later, including when the close was that replacement. Each new socket joins again and replaces the other tab.
**Evidence:** Two clients that reconnect on close, with the delay shortened to 60ms so the loop is obvious, produced 26 opens and 25 `4000 replaced` closes in 1.5s, and a single roster row that ended disconnected. At the page's real 700ms delay the two tabs would trade the worm about once a second for as long as both stayed open. A refresh of one tab does not do this, because the old page is gone. A phone and a laptop, or a tab the browser restored, does.
**Fix:** Reconnect only if the socket that closed is still the page's current socket. On the server, ignore a join that replaces a socket which is still receiving input, or debounce replacement.

#### M7. The host is told an action worked when the server ignored it

**Where:** `server/index.js:120`
**Status:** Verified.
**Why:** After the PIN matches, every recognised action sends `admin-ok`, including `startRound` returning false (already running, or nobody connected) and `forceEnd` returning on a lobby. The host page turns that into "Round started." or "Round ended."
**Evidence:** Right PIN, no players: phase stayed `lobby`, and the client still observed `admin-ok` for `start`. A second `start` during countdown was acked again. An unknown action is not acked, which is the right shape.
**Fix:** Ack with the resulting phase, or send a distinct "nothing changed" message. Disable Start in the host UI while `phase` is `countdown` or `playing`.

#### M8. An 8s stall replayed every frame; the backpressure check never ran

**Where:** `server/index.js:205`
**Status:** Verified for an 8s localhost pause. A multi-second phone stall that fills a small TCP window is Suspected to hit the guard later.
**Why:** The server skips a client only when `ws.bufferedAmount` is already over 64KB. That counter is data `ws` has not yet handed to the kernel. If the kernel send buffer still accepts writes, the counter stays 0 and every tick is written. The README says a slow client skips frames and then gets a keyframe.
**Evidence:** One of 16 sockets was `pause()`d for 8s during a 15-player round. The other clients stayed at a 37ms p95 gap. The paused client received 256 states, the same count as a healthy client. After `resume`, the median gap between those messages was 0.04ms and one gap was 8004ms: an 8s silence and then the whole round at once. `bufferedAmount` on the server sockets never left 0, so the 64KB branch did not run. This host's `tcp_wmem` max is 4MB; 8s at ~210KB/s is about 1.7MB, which fits. The "others stay smooth" half of the design held, because each socket writes independently. The "skip, then one keyframe" half did not.
**Fix:** Remember the last tick you actually delivered to that socket. If you skipped, or if the last delivered tick is more than a couple behind, send one keyframe and drop the backlog even when `bufferedAmount` is 0. Set a modest send-buffer high-water mark so the kernel cannot hide a full second of snapshots.

#### M9. Colour is the only way to tell worms apart, and several colours collide

**Where:** `shared/constants.js:54`, `public/render.js:75`
**Status:** Verified as distances. No participant with a colour-vision deficiency looked at the projector (that part is Suspected to match the numbers).
**Why:** Fifteen players, one solid stroke each, no dash, no shape. On a phone the names are hidden (C1). Luminance against `#07091A` is fine: the worst player colour, `#4C7DFF`, is 5.35:1, and every other player colour is higher. UI grey `#9398b8` is 6.98:1 on the page background and 5.89:1 on the raised panel, so ordinary text contrast is not the defect.
**Evidence:** Closest pairs in sRGB distance: `#FF3B5C`/`#FF5A3C` 45, `#FF7A1A`/`#FF5A3C` 47, `#FFD23F`/`#C8F542` 65. Under a linear protan/deutan/tritan simulation the closest simulated pairs dropped to about 5–16 (tritan `#FF3B5C`/`#FF5A3C` at 5.4, deutan `#FF7A1A`/`#FF5A3C` at 6.5, deutan `#B56BFF`/`#2BFFC6` at 16). Those are the reds, the orange, the two purples, and cyan against mint.
**Fix:** Cut or redraw the near-duplicate reds and the cyan/mint pair. Add a second channel: a dash pattern, a collar shape, or a short name that is always drawn by the head, including on phones. Check the set under a simulator on the projector, where the trails are actually 6px.

#### M10. A body whose phone has already left can still be crowned

**Where:** `server/sim.js:370`, `server/sim.js:151`
**Status:** Verified.
**Why:** During the 8s grace the disconnected player still counts as a contender. Last-alive runs before the grace expiry on that tick. If everyone else has crashed, the sleeping phone wins.
**Evidence:** Three players disconnected on the same tick. The round ended at 7367ms, reason `last`, winner the third player, who was still `alive` and not `connected`. The other two had hit something first. This matches the README's "the curve keeps moving" rule, and it will look like a bug when the winner's chair is empty.
**Fix:** A disconnected player can still die and can still block, and they do not receive the 250. If they are the last body, end the round with nobody crowned, or crown the last player who is still connected.

### Low

#### L1. Names can reorder the projector with bidi controls; they are not XSS

**Where:** `server/index.js:282`, `public/render.js:292`, `public/screen.js:77`
**Status:** Verified.
**Why:** The sanitiser strips characters below U+0020, collapses whitespace, and cuts to 16 code units. It keeps `<`, `>`, and `U+202E`. Every score, toast, and canvas label found in the client is `textContent` or `fillText`. There is no `innerHTML` in the client.
**Evidence:** `"<script>alert(1)</script>"` is stored as `"<script>alert(1)"`. A name containing U+202E is stored unchanged. Newlines are removed (`"Sam\nAdmin"` → `"SamAdmin"`). A blank name becomes `Guest`.
**Fix:** Strip the bidi overrides (U+202A–U+202E, U+2066–U+2069) and the other default-ignorable controls. Keep using text APIs. Escaping on top of `textContent` is optional; the bidi strip is the one that changes what the room sees.

#### L2. The published stack caps do not bind

**Where:** `server/effects.js:31`, `server/sim.js:666`, `shared/constants.js:40`
**Status:** Verified.
**Why:** A second copy of an effect replaces the timer. It does not add a second multiplier. The only delay sources are latency (300ms) and DDoS (100ms). The only speed sources are one throttle, one QoS, and one DDoS.
**Evidence:** Two latency gives left a single latency effect. Latency plus DDoS was 400ms, under the 800ms cap. Throttle × QoS × DDoS was 0.775. The reachable speed range with one of each is 0.546–1.42, inside the clamps of 0.40–1.85. Loss plus DDoS was 0.402, under the 0.70 cap. Expiry itself works: a new steer after a latency effect's `until` was ready on the same tick, and a bufferbloat queue flushed at 467ms and was empty afterwards, with the effect gone.
**Fix:** Either let a second pickup stack until the cap, which is what the README says, or lower the README to the numbers the server can actually produce. The queue cap of 80 and the sample caps (24 delays, 30 drop marks, 40 events) held under a 500-input flood.

#### L3. The small accessibility misses sit on top of C1

**Where:** `public/snow.js:8`, `public/styles.css:81`, `public/styles.css:127`, `public/index.html:32`
**Status:** Verified in CSS and the DOM. iOS pointer-capture quirks are Suspected.
**Why:** `prefers-reduced-motion` stops the string of lights and cuts the snow count to 16. The snow keeps moving, and the snow canvas is painted over the arena. The steering halves do not set `touch-action: none` (the body does, and `touch-action` is not inherited), and they are `aria-hidden`. The Effects control measures 76×40px, under a 44px target. The pads measure 58px tall and are fine. The host buttons are 64px. The arena's accessible name is "Arena", and the countdown is not in a live region (the toast is).
**Evidence:** Computed style in the viewport pass: body `touch-action` is `none`; `#touch-left` is `auto`; `#help-btn` is 40px tall; `#pad-left` is 58px tall. Touch halves on an iPhone 14 portrait are about 195×322, which is a large target aimed at a 1.6px worm.
**Fix:** Honour reduced motion by not animating snow. Put `touch-action: none` on the touch layers. Give the Effects control 44px of height. Put the countdown and the "you're out" line in an assertive live region. A one-handed player can reach one pad with the thumb and has to shift the phone for the other; a single horizontal slider, or tilt, is the one-handed scheme, and it can wait until the camera is fixed.

### Nit

#### N1. The PIN and the player token are `Math.random`

**Where:** `server/index.js:307`
**Status:** Verified by reading.
**Why:** `randomPin` and `randomToken` use `Math.random`. The PIN is already exhausted by search (H3). The token is long enough for a party, and it should still come from `crypto`.
**Fix:** `crypto.randomInt` for a long PIN, `crypto.randomBytes` for the token. This only matters after H3's rate limit exists; otherwise the PIN is exhausted by search, not by predicting the PRNG.

#### N2. Dead players keep effect objects until the lobby

**Where:** `server/effects.js:23`, `server/sim.js:313`
**Status:** Verified.
**Why:** `pruneEffects` runs only for a living player. A corpse keeps the array until `enterLobby` clears it. New inputs still see `until > now` and do not apply a finished effect, so this is leftover memory for the length of the round, not a stuck impairment.
**Fix:** Prune in the lobby sweep, or prune every player at the top of the tick. Not worth doing on its own.

## What was checked and held

- **Position and score cannot be spoofed.** A living player was sent `{x: 1, y: 1, score: 99999}` inside an input. The body kept integrating (436.7 → 421.9) and the score rose by about one survival tick (4.67 → 5.67), not to 99999. Steer values outside −1/0/1 are clamped in `clampSteer`.
- **Reconnect inside the grace window keeps the worm**, when the seat is still yours (see C3 for the case where it is not).
- **Duplicate names** become `Sam` and `sam 2` while both are connected.
- **A 16th player with everyone still connected** is spectating, with an explicit error.
- **Walls and your own ink pay nobody. Someone else's ink pays them even if they are already dead.** Both got a kill on a same-tick mutual crash, and neither got the 250.
- **The happy-path impairments match the README.** The unit suite covers the 300ms hold, jitter wobble, loss, throttle versus QoS, the 450ms bufferbloat dump, DDoS sparing the attacker, firewall, anycast, edge prediction, and FEC as one charge. A direct probe also confirmed effect expiry and the queue cap of 80.
- **Tick time is exact.** `nowFromTick(2700)` is 90000, monotonic, max step 34ms. Under the 15-player load the delivered rate was 30.0–30.05 Hz. There is no client-side simulation to drift; phones render the latest snapshot.
- **A flood of small inputs did not move the tick.** One client sent 228,200 extra steers in 6s (about 38,000/s). The tick stayed at 30 Hz with a 38ms max gap. There is still no rate limit. A flood of 16KB frames, up at `maxPayload`, was not measured.
- **Path traversal is rejected.** `/health` and `/shared/constants.js` are intentionally public.
- **The host phone is not a special socket.** If that phone dies, the round continues, and any client with the PIN can still start, end, and reset. That is a good property. It is also why H3 matters.
- **Fifteen headless bots finish three short rounds** and a new process reads the same score file. That test passed. It uses a 3.5s round and does not cover C2, C3, H1, H2, or H3.

## Architecture

The split is the right one for this game. `shared/constants.js` is the rule book. `sim.js` is a pure function of `step` and is what the tests call. The browser sends a steer and paints what comes back. That is why position and score spoofing failed, and it is worth keeping.

The strains:

- `sim.js` is about a thousand lines and also owns spawning, pickups, scoring, copy for the toasts, and the network-facing player DTO. The seat rules are split in a way that already drifted: the two-minute hold lives in `evictIdle`, and the join path has a second, harsher eviction (C3).
- The process is one loop on `setTimeout(…, 5)` (`server/index.js:221`). A throw from the score write or from `ws.send` ends the process (M4). There are no tick timings in the process; the numbers in this review were measured from outside.
- Snapshots are correct and easy to follow, and they allocate a full JSON state per client per tick (H5). Trail history is stored twice (`game.trail` plus `player.render`) for the length of the round, then cleared in the lobby. The 10-minute run shows that trail count returning to 0 between rounds; the small heap rise in that run is discussed with the table.
- Tests are good on the physics they name and silent on the party paths: ties, the 16th player, a disconnect during a round, the PIN, snapshot size, and spawn headings. One test is named for a gap and does not create one (M1).
- HTTP and the WebSocket share the port, with `perMessageDeflate: false` and a 16KB payload cap. That is a sensible LAN default. There is no origin check on the socket, so a page the phone already has open can connect to the laptop's LAN address. On current mobile browsers private-network restrictions sometimes block that. It was not tested here.

## Improvement ideas

Ranked by value for one office party, divided by how much code moves.

1. **Aim spawns at the centre and stop grace at the margin (C2).** A few lines. It is the difference between a first round and a wall of "you're out".
2. **Honor the two-minute seat, and delete ink with the player (C3).** A few lines in `join`, plus a grid sweep. This is the Wi-Fi-blip fix.
3. **Phone camera, then Bjørn's toggle and round modes.** The measured full-arena view is not playable on a phone (C1), and a landscape-only restack still leaves a ~2px trail. The phone default should be a chase camera centred on your worm, with a minimap and edge indicators, plus a control that switches back to today's full arena. `/screen` and `/host` stay on the full arena.

   **Bjørn's suggestion — camera toggle.** Let each player switch on their phone between a chase camera (centred on their own worm, Slither-style) and the current full-arena view. A chase camera hides everyone else, and in this game that information is the game: cutting someone off, seeing a trap, seeing a packet or an attack coming. Keep the full arena as a view they can get back to in one tap, and give the chase camera a minimap or edge indicators so an off-screen threat is still announced. The projector and the host stay on the full arena.

   **Bjørn's suggestion — modes built on that choice, picked per round.** Prefer a choice at the start of each round over a lobby setting. Two modes. A big, sprawling arena played with the chase camera, for longer survival. A tighter board, small enough that every phone can read the whole arena at once, for tactical rounds. Consequences worth deciding up front: the arena size is per round, so spawn spacing and how fast the ink fills the map change with the mode; the projector stays a full view of whichever board is live, zoomed out when the board is the big one; the night's board can be split by mode, or one board will be dominated by whichever mode pays more per minute.

4. **Replace the PIN (H3).** Long random value, rate limit, no log line, no query string. Small, and it is the difference between a guest ending the night and not.
5. **Steer 0 when the page hides, and take a wake lock on Join (H4).** Small. Stops a locked phone winning, or spiralling, for the rest of the round.
6. **Collide after all the moves, and break score ties like the board (H1, H2).** Small, and it removes a permanent advantage for the people who joined first.
7. **Size gaps in pixels (M1) and drop stale jitter inputs (M2).** Small. Throttle stops being a sealed room, and jitter stops yanking the stick backwards.
8. **A palette with a second channel (M9), snow that actually stops, 44px on Effects.** Small. Do this after the camera, or the new colours are still 1.6px wide.
9. **Keep the process alive when the score file fails (M4).** Small. Write, then swap, and never replace a good file with an empty parse.
10. **Cut the steady 29 Mbps (H5) if the rehearsal on the real AP stutters.** One shared snapshot per tick and a cheaper keyframe. Worth doing only after a phone in the actual room shows trouble; the CPU does not need it.
11. **Round shape for 15 people.** Bot rounds with random steer end in 7–16s (median death about 6s, five seeds), so the 90s clock rarely fires and a DDoS, which is 2/30 of pickups and about one every 33s while packets are spawning, often does not appear at all. One kill is 100 points, about three of those whole rounds of survival, and the win is another 250. A careful room will live longer than the bots, and the same ratios still mean the night is kills and wins, not survival. Shorter impairments (5s is a long time once the map has ink), a placement pay for 2nd and 3rd, and a win bonus that does not dwarf a clean round would make a comeback possible across a handful of rounds. Pair that with Bjørn's short tactical mode so a round is short on purpose.

## Load test

Method, not shipped code. A harness outside the repo imported `start` and opened real `ws` clients. Players joined, sent a steer about every 50–70ms, and the first client sent `admin`/`start` whenever the phase was `lobby`. Each client recorded `Buffer.byteLength` of every message and the gap since the previous message. The server's `step()` cost was timed separately with `process.hrtime.bigint` over 50–200 calls. The 10-minute run called `global.gc()` every 15s (`node --expose-gc`) and wrote `process.memoryUsage()`. Clients and the server shared one process, so RSS includes the client sockets and is an upper bound on the server alone. `bufferedAmount` was sampled inside a `WebSocket.prototype.send` patch on the same `ws` module the server uses.

| | 15 play + screen + host (20s) | 15 play + 15 spectate (15s) | stalled client (8s) | input flood (6s) |
| --- | ---: | ---: | ---: | ---: |
| Delivered tick | 30.05 Hz | 30.00 Hz | others held ~30 Hz | 30.00 Hz |
| State gap p50 / p95 / max | 32 / 37 / 38 ms | 32 / 37 / 39 ms | 32 / 37 / 38 ms | 32 / 37 / 38 ms |
| Bytes per client | 211 KB/s | 208 KB/s play | 221 KB/s others | 206 KB/s |
| Aggregate outbound | 28.6 Mbps | 48.8 Mbps | 28.2 Mbps | 26.2 Mbps |
| Largest frame | 27 KB | 7 KB | 7 KB | 7 KB |
| Isolated `step()` | 0.005–0.05 ms | | | |
| Synthetic 90s keyframe | 682 KB, 31 ms to stringify ×15 | | | |

The stalled row is the case in M8: the paused client later received 256 frames in one burst, and `bufferedAmount` stayed 0. The flood row is 228,200 extra steers in 6s from one client.

Heap after a forced GC, 15 players plus a screen socket and a host socket, random steer, rounds auto-started, 90s round limit (the bots die long before that). 41 samples, every 15s, for 10 minutes. The process exited on the 600s sample.

| t | RSS | heapUsed after GC | rounds started | trail points |
| ---: | ---: | ---: | ---: | ---: |
| 0s | 73.9 MB | 8.9 MB | 0 | 0 |
| 15s | 81.9 MB | 9.9 MB | 3 | 767 |
| 1 min | 90.1 MB | 10.0 MB | 11 | 0 |
| 2 min | 105.0 MB | 10.5 MB | 20 | 747 |
| 3 min | 107.0 MB | 10.8 MB | 30 | 640 |
| 5 min | 107.8 MB | 11.4 MB | 49 | 889 |
| 8 min | 110.2 MB | 11.9 MB | 80 | 351 |
| 10 min | 113.5 MB | 13.0 MB | 100 | 789 |

Peak RSS was 114.2 MB. Peak `heapUsed` after GC was 13.8 MB. Across 100 started rounds the retained heap rose by about 4MB, and RSS rose by about 30MB in the first two minutes and by another 9MB after that. Trail length was 0 in 5 of the 41 samples and otherwise a few hundred to roughly 1,300 points: a mid-round bot trail, cleared when the round ends. The clients live in this same process and store every inter-message gap for the whole run (17 sockets, about 30 messages a second, 600 seconds). That array is a few MB of the heap, so the 4MB rise is not a pure server measurement. What is clean is the trail count returning to empty, and the separate queue probe: 500 latency inputs left the queue at its cap of 80, and a finished bufferbloat effect left nothing held. There is no unbounded ink list and no unbounded input queue across a 10-minute party. A residual megabyte-scale rise is still there, and this run cannot pin it on the server rather than the harness.

### Appendix — how the numbers were taken

```javascript
// Throwaway. Not part of the game.
const gaps = [];
let last = 0, bytes = 0;
ws.on("message", (raw) => {
  bytes += Buffer.byteLength(raw);
  const now = performance.now();
  if (last) gaps.push(now - last);
  last = now;
});
// Players: join, then every 50ms { type: "input", seq, steer: -1 | 0 | 1 }.
// When phase is "lobby", one client sends { type: "admin", pin, action: "start" }.
// Tick rate = game.tick / wall seconds. Aggregate Mbps sums received bytes.
// 10 min: global.gc(); process.memoryUsage() every 15s.
```

Isolated step timing was `process.hrtime.bigint()` around `step(game)` after painting a dense grid, so the cost of collision could be separated from JSON.
