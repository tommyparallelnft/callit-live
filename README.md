# Call It — live challenge proof of concept

A creator sets up a challenge on their phone — tap a preset, or describe one in
plain language and let the app work out the rules — then everyone watching bets
$1 a round on the outcome. Real devices, server-authoritative rounds, sub-second
WebRTC video.

## Challenge formats

Six presets ship in `lib/presets.js`:

| Preset | Layout | Viewers do |
|---|---|---|
| Card flip | multi-choice | pick one of the five Parallel factions |
| Coin flip | binary | heads or tails |
| Make or miss | binary | one attempt, does it go in |
| Rep showdown | multi-contender | pick who wins |
| Streak run | attempt run | YES/NO on N tries in a row |
| Guess the number | measured | type a number, closest without going over |

Anything else the creator types goes through the spec engine in `lib/spec.js`,
which returns the same shape. Both screens render from that one spec, so a new
format needs no new UI.

**Layout is derived, never trusted.** `normalizeSpec` works out the layout from
what the data actually contains rather than reading a `layout` field. A model
that returns three contenders alongside `layout: "head_to_head"` still renders
correctly, which is what keeps the UI consistent across arbitrary descriptions.

## AI setup

Set `ANTHROPIC_API_KEY` in the Railway variables and the creator gets a "Let AI
work out the rules" toggle. Optionally set `ANTHROPIC_MODEL` (defaults to
`claude-sonnet-5`).

The call runs **on the server**, so the key never reaches a browser. Claude is
forced into a single tool call against a JSON schema, so it cannot return prose
or a malformed spec. If the key is missing or the call fails, the rules engine
takes over and the creator is told which one read their description.

## Run it locally

```bash
npm install
npm start
# http://localhost:3000
```

Open one tab as the creator, another as a spectator, same room code.

Camera needs a secure origin. `localhost` counts, so local dev works. Phones on
your wifi hitting your laptop's LAN IP do **not** — deploy, or use a tunnel
(`npx localtunnel --port 3000`).

## Deploy to Railway

1. Push this folder to a GitHub repo.
2. Railway → **New Project** → **Deploy from GitHub repo** → pick it.
3. Nothing to configure. Nixpacks detects Node, runs `npm start`, and injects
   `PORT`, which `server.js` reads.
4. Settings → Networking → **Generate Domain**.
5. Open the domain on your phone as the creator, share the URL, everyone else
   joins as spectators.

Railway gives you https, which is what unlocks the camera on phones.

## How a game works

Everyone joins with a name — it's required, and it's what shows on the board.
The creator sets how many cards the game runs for, then starts it. After the
last card the game ends on its own and everyone sees final standings.

| Step | Who | What happens |
|---|---|---|
| Set cards, start game | creator | Ledger resets, players locked in |
| Open betting | creator | Server starts a 12s timer, broadcasts `endsAt` |
| Bet | spectators | One faction each, **$1 stake**, changeable until lock |
| Lock | timer or creator | Server rejects bets from here on |
| Flip + tap the faction | creator | Server settles the pot and pushes the result |
| …repeat until the last card | | Then final standings, ranked by net |

### The money

Every bet stakes **$1**. All stakes go into one pot, and **everyone who called
it correctly splits the pot evenly**.

- 3 players bet, 2 call it right → pot is $3, winners take $1.50 each, so
  they're up $0.50 and the third is down $1.
- **Nobody calls it right → the pot rides onto the next card.** A rolled-over
  pot makes the following flip worth much more, which is the best moment in the
  format.
- Rounding remainders go to the last winner so the pot always balances to the
  cent.

The whole game is zero-sum: total staked equals total paid out plus anything
still riding at the end. This is play money for an experiment — there is no
deposit, payout, or wallet anywhere in the code, by design.

The clock is server-side. Clients render a countdown from a broadcast timestamp
rather than running their own timer, so nobody can win by having a slow phone.

## Architecture

```
server.js          Express + ws on one port. Rooms, round state machine,
                   scoring, and WebRTC signalling relay.
public/app.js      Both roles in one client. Screen switches on join.
public/style.css   Mobile-first, dark, one column.
```

**Video is WebRTC mesh.** The creator opens one `RTCPeerConnection` per
spectator and sends their camera to each. No media server, no third-party
account, and latency low enough that betting stays honest.

That mesh is the ceiling on this build: the creator's *upload* carries one copy
of the stream per viewer. Fine for a demo with a handful of people, roughly
5–8 on decent wifi. Past that, the fix is an SFU — LiveKit Cloud or mediasoup —
where the creator uploads once and the server fans out. The signalling shape
here maps onto that directly.

**No TURN server.** ICE uses public STUN only, so two devices on the same wifi
or on ordinary home networks connect fine. Some corporate and mobile-carrier
NATs will refuse to hole-punch, and those viewers see "Video could not connect
through this network" while betting keeps working. If that shows up in testing,
add a TURN service (metered.ca and Twilio both have small free tiers) to the
`ICE` array in `public/app.js`.

## Known limits

- State is in memory. A redeploy or crash clears rooms and the ledger.
- One creator per room code, enforced server-side.
- No auth. Anyone with the room code can join and bet.
- Points are not money and there is no payout path, by design.
