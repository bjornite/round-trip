# Round Trip

A browser party game for a CUJO AI office Christmas party. Everyone steers a curve that leaves a trail. Touch a trail or the wall and you are out. Last one alive takes the round.

It plays like *Achtung, die Kurve!* with a slither of collectible packets. Attacks really do delay, drop, speed up, or widen somebody else's steering. Buffs slow you down, sharpen your turn, or let you slip through ink. One gold packet only pretends to. Your phone shows the numbers, and the worm glows while an effect is on.

About fifteen people can share one arena on the office Wi-Fi.

## Run it

```bash
npm install && npm start
```

The process prints the URLs and the host PIN:

```
Local    http://127.0.0.1:4317
LAN      http://192.168.1.20:4317
Screen   http://192.168.1.20:4317/screen
Host     http://192.168.1.20:4317/host
PIN      4821
```

Phones and laptops on the same Wi-Fi open the LAN URL. Put `/screen` on the projector. The PIN is only for the person running the party.

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `4317` | HTTP and WebSocket port |
| `HOST_PIN` | random 4 digits | Unlocks host controls |
| `DATA_DIR` | `./data` | Where `leaderboard.json` is written |

Node 20 or newer.

## Controls

- **Desktop:** hold `A` / `←` to turn left, `D` / `→` to turn right. Release both to run straight.
- **Phone:** hold the left or right half of the arena, or the buttons along the bottom.
- Turning is continuous. You do not tap to change direction once; you hold the turn.
- Gaps open in your trail at random. That is the only clean way through your own ink.

Join with a name. You keep a colour for the session. Leave and come back on the same browser and you reclaim it, including mid-round if you return within 8 seconds. A new person who arrives during a round waits for the next one. The arena holds 15 players; someone who has been gone for two minutes in the lobby frees a seat.

## How a round scores

| Event | Points |
| --- | --- |
| Each second you survive | 10 |
| Someone dies on your trail | 100 |
| You are the last one alive, or ahead when time runs out | 250 |
| Picking up a real packet | 40 |

A round lasts until one player is left, or 90 seconds, whichever comes first. Crashing into your own trail does not pay anyone. Walls do not either. The **this round** list is the live round. **Tonight** adds every finished round and is written to `data/leaderboard.json`, so a server restart keeps the session. The gold Bandwidth packet pays nothing and adds no ink.

## Starting a round

Anyone in the room can start. On a phone, **Start round** opens a 10 second countdown on every phone and on the projector. Any *other* player can tap **Not ready / Cancel**, and the room sees who cancelled. When the 10 seconds finish, the usual 3-2-1 plays and the round starts on its own. The same button is there between rounds, under the scoreboard.

The host desk and `/screen?pin=` can still start immediately. That skips the 10 second wait. **End round** on the host desk also cancels a countdown that is already running.

## Packets

Packets spawn on the field during a round. Coral ones are attacks and hit the nearest living opponent. Green ones help the player who picks them up. The gold one is a joke. DDoS hits everyone except you.

In this game, slower and sharper is easier. Faster and wider gets you killed. Buffs are the helpful direction. Attacks are the harmful one, aimed at somebody else. A red/purple glow on a worm is a debuff. A green/cyan glow is a buff.

The effects are applied on the server, to that player's input queue and movement. The client only sends a steer value. Bandwidth is the exception: the server records it and then changes nothing.

### Attacks (someone else)

| Packet | Who | Lasts | What it actually does |
| --- | --- | --- | --- |
| Latency spike | Nearest opponent | 5 s | Steering waits an extra **300 ms**. |
| Jitter | Nearest opponent | 5 s | Each input waits a random **0–220 ms**, and the heading wobbles. |
| Packet loss | Nearest opponent | 5 s | About **32%** of steering packets are dropped, and some ticks run straight. |
| Line rate | Nearest opponent | 5 s | Speed rises to **148%**. Harder to thread. |
| Route flap | Nearest opponent | 5 s | Turn rate falls to **55%**. Corners get wide and clumsy. |
| Bufferbloat | Nearest opponent | 6 s | Inputs sit in a queue for about **450 ms**, then the stored turn hits in one burst (capped so it is a whip, not a spin). |
| DDoS | Everyone else | 4.5 s | **+100 ms**, **12%** loss, **128%** speed and **72%** turn rate. You are spared. |

### Buffs (you)

| Packet | Who | Lasts | What it actually does |
| --- | --- | --- | --- |
| Traffic shaping | You | 5 s | Speed drops to **66%**. More time to steer. |
| Route optimisation | You | 6 s | Turn rate rises to **170%**. Sharper corners. |
| GRE tunnel | You | 3.2 s | You pass through trails. Walls still stop you. |
| TTL trim | You | instant | Your own trail is cut to **55%** of its length. |
| Null route | You | ~0.7 s | A long gap opens in your trail immediately. |
| FEC shield | You | until it pops | You survive the next crash. The shield shoves you clear and cuts a hole in the ink. |
| Anycast hop | You | instant | You jump ahead along your heading to a clear spot. The hop leaves no trail. |
| Firewall | You | 6 s | Incoming attacks are discarded. |
| Edge cache | You | 5 s | You see a short prediction of where the other curves are headed. |

### Joke

| Packet | Who | Lasts | What it actually does |
| --- | --- | --- | --- |
| Bandwidth | You | 2.2 s of sparkle | A gold **+1000 Mbps** pickup. No change to speed, turning, trail length, score, latency, jitter, loss, or ΔQ. A moment later the toast admits that bandwidth doesn't fix latency. |

Speed multipliers stack and then clamp between 40% and 185%. Turn multipliers stack between 40% and 220%. Extra delay stacks up to 800 ms. Loss probabilities combine up to 70%. A second copy of the same effect refreshes its timer. A firewall does not block your own packets.

## The pipe on your screen

On a phone the live numbers sit in a strip across the top of the arena: latency, jitter, loss, and each active effect as a large icon with a countdown ring. Green/cyan is a buff, purple is a debuff, gold is the bandwidth joke. The side panel still has the sparkline and the full set of figures on a wide screen. It is tucked away on a phone so the arena can have the room.

The projector draws the same effects on the worm (a coloured aura) and as a short badge beside the name, both on the curve and in the round list.

- **RTT** — the round trip your browser just measured on a WebSocket ping, not including game impairments.
- **Latency** — one-way RTT plus whatever the impairments are adding right now, including a bufferbloat queue as it fills.
- **Jitter** — the spread of recent input delay, or half the jitter effect while it is on, whichever is larger.
- **Loss** — the drop chance the server is applying.
- **Input** — age of the steer command that actually moved you, plus one-way RTT.
- **ΔQ** — a party-scale quality-attenuation figure. Lower is cleaner.

```
ΔQ ≈ one-way delay + 1.5 × jitter + 250 × loss
```

One-way delay here is transit plus the active impairment (the latency spike, the DDoS bump, or the current bufferbloat hold). The sparkline is effective latency over the last 10 seconds, sampled five times a second. A clean LAN keeps RTT small and flat. A latency spike leaves RTT alone and lifts the latency line by about 300 ms. That split is the point.

## Running the party

1. Start the server on a laptop plugged into the office network. Leave the terminal visible so you can read the PIN.
2. Open `/screen` on the projector. The page shows the arena, tonight's board, a join URL and a QR code for whatever host you used to open it. Open it via the LAN IP, not `localhost`, or the QR code will point phones at themselves.
3. Open `/host` on your phone. Enter the PIN.
4. People join from `/`, pick a name, and get a colour.
5. People tap **Start round** on their phones, or you tap it on the host desk. Rounds return to the lobby on their own; start the next when you like.
6. **End round** crowns whoever is ahead.
7. **Drop packets** if a round is too quiet.
8. **Reset tonight's scores** needs a second tap. It clears the JSON file too.

If a phone sleeps, that curve keeps its last steer for 8 seconds and can still crash. Rejoin inside that window and you have the stick again. After that the curve is out and the trail remains until the round ends.

`/screen?pin=4821` adds Start and Drop buttons on the projector. Don't put the PIN in a URL that ends up on the big screen if the room can see the address bar.

## If the office Wi-Fi isolates clients

Many guest networks stop phones from reaching a laptop. Use a phone hotspot with the laptop joined to it, or host the process somewhere that has a public URL.

The app is one Node process: static files and WebSockets on the same port. Any host that allows WebSockets works. Set `PORT` from the platform and leave `npm start` as the start command.

### Render

1. Push this project to a Git repository and create a Render **Web Service**.
2. Build command: `npm install`. Start command: `npm start`.
3. Render sets `PORT`. WebSockets are supported.
4. The free instance sleeps when idle, and its disk is ephemeral, so `data/leaderboard.json` disappears when the instance spins down. A paid disk mounted at `data/` keeps tonight's scores. Set `DATA_DIR` if you mount it somewhere else.

### Fly.io

```bash
fly launch --no-deploy
fly deploy
```

Use the generated `PORT`. Add a [volume](https://fly.io/docs/volumes/) mounted on `/data` and set `DATA_DIR=/data` if the scoreboard should outlive a restart. Without a volume, scores live only as long as the machine does.

### Railway

New project from the repo, start command `npm start`. Railway provides `PORT`. Attach a volume at `data/` for the same reason.

On every host, set `HOST_PIN` to something you can remember. Open `/screen` and `/host` on the public URL. Phones do not need to be on the same network.

## Soundtrack

The score is generated in the browser with the Web Audio API. There are no music files and nothing to license. Oscillators, a noise buffer, a short gated-reverb impulse, and a step sequencer run on their own timer, off the canvas loop.

It is a dark synthwave bed for the `#0002BE` arena: minor keys, an arpeggiated saw bass, a gated-reverb snare, detuned pads, and a little sleigh-bell percussion in the lobby.

| Cue | When | Tempo | Character |
| --- | --- | --- | --- |
| Lobby | Waiting, and between rounds | 95 BPM | Sparse D-minor arp, warm pad, sleigh-bell hats, a short chime phrase |
| Round | Countdown and live play | 122 BPM | Four-on-the-floor, driving arp. Busier hats, a lead, and a higher filter as fewer curves remain |
| Sting | Round over | 122 BPM, two bars | Rising line into an A-major chord and bells. Plays once |

The round arrangement starts restrained with a full field and opens up as the alive count falls. One player left is the busiest version.

Music plays on `/screen`. The projector shows **Click to enable sound** until the first click or tap (browsers block autoplay). Mute and volume sit in the footer and are stored in `localStorage` under `round-trip-screen-audio`.

Phones and laptops stay quiet. **Sound** in the player header turns the same score on for that device only, plus short effects: a pickup blip, a hit when an attack lands on you, and a crash. That choice is `round-trip-play-audio`, muted by default. `/host` has a **Music** on/off switch (`round-trip-host-audio`) so the desk can monitor without adding another speaker to the room.

Attacks degrade the music for under a second, on the projector when anyone is hit and on a phone only for that player's own pipe:

| Packet | What you hear |
| --- | --- |
| Latency spike | The sequence stalls and the pitch drops, like a tape stop |
| Jitter | Pitch wobble |
| Packet loss | A few beats drop out |
| Bufferbloat | The mix muffles, then opens in a short burst |
| DDoS | A bitcrushed patch |

Buffs leave the score alone. Picking up Bandwidth plays a brighter sting on that phone and then nothing else. A fresh copy of the same impairment can glitch again; a DDoS that tags the whole field is one crush, not fifteen.

To bounce a demo without playing the game, render about twenty seconds of each cue (and a round with the five glitches) through headless Chrome:

```bash
node scripts/render-soundtrack.mjs
```

That writes 16-bit WAVs next to the command's output directory using `OfflineAudioContext`.

## Tests

```bash
npm test
```

That runs:

- collision: walls, trails, gaps, your own neck, the FEC shield, disconnect grace
- scoring: survival, kill credit, last-alive bonus, timed win, and a leaderboard file that reloads after a new process
- every impairment and fix, including the 300 ms queue, jitter wobble, dropped inputs, line-rate speed-up, route-flap wide turns, traffic-shaping slowdown, bufferbloat burst, DDoS, sharper turns, ghosting, trail trim, forced gaps, firewall, anycast, edge-cache prediction, and a bandwidth pickup that changes nothing
- spawn headings for 2 to 20 players: straight for the first 3 seconds, nobody hits a wall and no two opening paths meet
- the player countdown: a 10 second arm, a cancel that names who was not ready, a start from the scoreboard, and a host start that still skips the wait
- a headless match: 15 WebSocket bots play three rounds, then a fresh server reads the same score file
- soundtrack: which cue plays for each phase, how intensity follows the alive count, which impairment maps to which glitch, and a mocked AudioContext that schedules notes off the render loop

## How it stays in sync

The server ticks at 30 Hz and owns positions, gaps, collisions, packets, and score. Clients send `{ steer: -1 | 0 | 1 }` and render what comes back. Impairment delay is a timestamp on the server's input queue, so a latency spike is a late turn, not a label.

Snapshots are small deltas of new trail points, with a full trail every five seconds and whenever the ink is carved. A slow client skips frames and then gets a keyframe, so one bad phone does not pile up a burst for everyone else. Pings used for the RTT readout are separate from steering, which is why RTT can stay low while latency jumps.

## Brand

Colours were taken from [cujo.com](https://cujo.com) on 1 December 2026, not from the older teal device mark:

- primary blue `#0002BE` (inline CSS on the homepage)
- dark section `#0002C5`
- logo ink `#253588` (`cujo-logo-main.svg`)
- supporting blues `#27358A`, `#434593`, `#414695`
- light surfaces `#EBEBFD`–`#E6E6F9`

The marketing site is a light page. The arena is a dark field (`#07091A`) so fifteen trails read on a projector, with `#0002BE` / `#5B68FF` for the chrome. Player colours are a separate set of fifteen, chosen to stay apart on that field. Snow and a short string of status lamps are the Christmas; the type is the system UI stack so a locked-down LAN does not have to fetch fonts. The site itself uses DM Sans and DM Mono.
