'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');

const { normalizeSpec, rulesParse } = require('./lib/spec');
const { PRESETS } = require('./lib/presets');
const llm = require('./lib/llm');

const PORT = process.env.PORT || 3000;
const STAKE = 1;                    /* every bet costs $1 */

const app = express();
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.get('/healthz', (_req, res) => res.json({
  ok: true,
  rooms: rooms.size,
  ai: llm.available(),            /* is a key present */
  model: llm.MODEL,
  node: process.version,
  fetch: typeof fetch === 'function'   /* Node 18+ - without this every AI call fails */
}));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

/* ------------------------------------------------------------------ */
/* rooms                                                               */
/* ------------------------------------------------------------------ */

const rooms = new Map();
let nextId = 1;

function makeRoom(code) {
  return {
    code,
    creator: null,
    spectators: new Map(),
    spec: null,
    game: { active: false, totalRounds: 5, roundsDone: 0, rollover: 0 },
    round: {
      n: 0,
      phase: 'setup',        // setup | lobby | open | locked | calling | revealed | gameover
      endsAt: 0,
      bets: new Map(),       // id -> optionId (pick layouts) or number (measure)
      result: null,          // optionId, or the measured number
      attempts: [],          // attempt_run: array of booleans
      pot: 0,
      timer: null
    }
  };
}

const getRoom = code => {
  if (!rooms.has(code)) rooms.set(code, makeRoom(code));
  return rooms.get(code);
};

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

/* how many dollars are on the table: one per pick, not one per person */
const picksOf = v => (v == null ? [] : (Array.isArray(v) ? v : [v]));
function stakedTotal(room) {
  let n = 0;
  room.round.bets.forEach(v => { n += isGuess(room.spec) ? 1 : picksOf(v).length; });
  return n * STAKE;
}
const newPlayer = (ws, name) => ({ ws, name, streak: 0, best: 0, wins: 0, staked: 0, returned: 0, net: 0 });

function send(ws, msg) {
  if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(msg)); } catch (_) {} }
}
function broadcast(room, msg) {
  send(room.creator, msg);
  room.spectators.forEach(s => send(s.ws, msg));
}

/* the list a viewer actually bets on */
function entrants(spec) {
  if (!spec) return [];
  return spec.contenders.length ? spec.contenders : spec.options;
}
const isGuess = spec => spec && spec.layout === 'measure' &&
  (spec.guessRule === 'closest_under' || spec.guessRule === 'closest');

function publicState(room) {
  const spec = room.spec;
  const list = entrants(spec);
  const tally = {};
  list.forEach(e => { tally[e.id] = 0; });
  if (!isGuess(spec)) {
    room.round.bets.forEach(v => {
      (Array.isArray(v) ? v : [v]).forEach(o => { if (tally[o] != null) tally[o]++; });
    });
  }

  const livePot = (room.round.phase === 'open' || room.round.phase === 'locked' || room.round.phase === 'calling')
    ? stakedTotal(room) + room.game.rollover
    : room.round.pot;

  return {
    t: 'state',
    room: room.code,
    creatorOnline: !!room.creator,
    ai: llm.available(),
    stake: STAKE,
    spec: spec ? {
      title: spec.title, subtitle: spec.subtitle, layout: spec.layout, scoring: spec.scoring,
      origin: spec.origin, contenders: spec.contenders, options: spec.options,
      attempts: spec.attempts, performer: spec.performer, successRule: spec.successRule,
      successTarget: spec.successTarget, hitLabel: spec.hitLabel, missLabel: spec.missLabel,
      unit: spec.unit, unitLabel: spec.unitLabel, minValue: spec.minValue, maxValue: spec.maxValue,
      step: spec.step, decimals: spec.decimals, guessRule: spec.guessRule, lockSeconds: spec.lockSeconds,
      multiPick: spec.multiPick, maxPicks: spec.maxPicks
    } : null,
    game: {
      active: room.game.active, totalRounds: room.game.totalRounds,
      roundsDone: room.game.roundsDone, rollover: round2(room.game.rollover)
    },
    round: room.round.n,
    phase: room.round.phase,
    endsAt: room.round.endsAt,
    result: room.round.result,
    attempts: room.round.attempts,
    betCount: room.round.bets.size,
    pot: round2(livePot),
    tally,
    guesses: isGuess(spec) ? [...room.round.bets.values()] : [],
    stakedTotal: round2(stakedTotal(room)),
    board: [...room.spectators.entries()]
      .map(([id, s]) => ({
        id, name: s.name, net: round2(s.net), wins: s.wins, streak: s.streak,
        bet: room.round.bets.has(id) ? room.round.bets.get(id) : null,
        atRisk: round2(isGuess(spec) ? (room.round.bets.has(id) ? STAKE : 0)
                                     : picksOf(room.round.bets.get(id)).length * STAKE)
      }))
      .sort((a, b) => b.net - a.net || b.wins - a.wins)
      .slice(0, 30),
    viewers: room.spectators.size
  };
}

const pushState = room => broadcast(room, publicState(room));

/* ------------------------------------------------------------------ */
/* setting the challenge                                               */
/* ------------------------------------------------------------------ */

async function setChallenge(room, msg) {
  let spec = null, note = '';

  if (msg.presetId) {
    const p = PRESETS.find(x => x.id === msg.presetId);
    if (!p) return;
    spec = normalizeSpec(p.raw, p.name, 'preset');
    note = 'Preset · ' + p.name;
  } else {
    const text = String(msg.text || '').trim().slice(0, 600);
    if (!text) return;
    const wantAI = msg.useAI !== false;      /* default on - only an explicit false opts out */
    if (wantAI && llm.available()) {
      /* a known format never needs a model call, even when AI is on */
      const quick = rulesParse(text);
      if (quick && quick.origin === 'known') {
        spec = quick;
        note = 'Known format — matched instantly, no model needed';
      } else try {
        const raw = await llm.parseWithClaude(text);
        spec = normalizeSpec(raw, text, 'claude');
        note = 'Read by ' + llm.MODEL;
      } catch (err) {
        spec = rulesParse(text);
        note = 'Model unavailable (' + (err.message || 'error') + ') — used the rules engine';
      }
    } else {
      spec = rulesParse(text);
      note = spec && spec.origin === 'known'
        ? 'Known format — matched instantly, no model needed'
        : (wantAI && !llm.available()
            ? 'No ANTHROPIC_API_KEY on this server — used the rules engine'
            : 'Read by the rules engine');
    }
  }
  if (!spec) return;

  room.spec = spec;
  room.game.active = false;
  room.game.roundsDone = 0;
  room.game.rollover = 0;
  room.round.n = 0;
  room.round.phase = 'lobby';
  room.round.result = null;
  room.round.attempts = [];
  room.round.bets = new Map();
  room.spectators.forEach(s => { s.streak = 0; s.wins = 0; s.staked = 0; s.returned = 0; s.net = 0; });

  send(room.creator, { t: 'spec_note', note, origin: spec.origin });
  broadcast(room, { t: 'challenge_set', title: spec.title });
  pushState(room);
}

/* ------------------------------------------------------------------ */
/* round flow                                                          */
/* ------------------------------------------------------------------ */

function startGame(room, rounds) {
  if (!room.spec) return;   /* an empty room is allowed on purpose - it is how you rehearse */
  clearTimeout(room.round.timer);
  room.game.active = true;
  room.game.totalRounds = Math.max(1, Math.min(50, Number(rounds) || 5));
  room.game.roundsDone = 0;
  room.game.rollover = 0;
  room.spectators.forEach(s => { s.streak = 0; s.wins = 0; s.staked = 0; s.returned = 0; s.net = 0; });
  room.round.n = 0;
  room.round.phase = 'lobby';
  room.round.result = null;
  room.round.attempts = [];
  room.round.bets = new Map();
  broadcast(room, { t: 'game_start', totalRounds: room.game.totalRounds });
  pushState(room);
}

function openRound(room, lockSeconds) {
  if (!room.game.active || !room.spec) return;
  if (room.game.roundsDone >= room.game.totalRounds) return;
  clearTimeout(room.round.timer);
  room.round.n = room.game.roundsDone + 1;
  room.round.phase = 'open';
  const secs = Math.max(3, Math.min(60, Number(lockSeconds) || room.spec.lockSeconds || 12));
  room.round.endsAt = Date.now() + secs * 1000;
  room.round.bets = new Map();
  room.round.result = null;
  room.round.attempts = [];
  pushState(room);

  room.round.timer = setTimeout(() => {
    if (room.round.phase !== 'open') return;
    room.round.phase = room.spec.layout === 'attempt_run' ? 'calling' : 'locked';
    pushState(room);
  }, secs * 1000);
}

function lockNow(room) {
  if (room.round.phase !== 'open') return;
  clearTimeout(room.round.timer);
  room.round.phase = room.spec.layout === 'attempt_run' ? 'calling' : 'locked';
  pushState(room);
}

/* attempt runs resolve themselves the moment the outcome is decided */
function callAttempt(room, hit) {
  const spec = room.spec;
  if (!spec || spec.layout !== 'attempt_run') return;
  if (room.round.phase !== 'calling' && room.round.phase !== 'locked') return;
  if (room.round.attempts.length >= spec.attempts) return;

  room.round.phase = 'calling';
  room.round.attempts.push(!!hit);
  const hits = room.round.attempts.filter(Boolean).length;
  const left = spec.attempts - room.round.attempts.length;

  if (hits >= spec.successTarget) return settle(room, spec.options[0].id);
  if (hits + left < spec.successTarget) return settle(room, spec.options[1].id);
  if (room.round.attempts.length >= spec.attempts) {
    return settle(room, hits >= spec.successTarget ? spec.options[0].id : spec.options[1].id);
  }
  pushState(room);
}

function undoAttempt(room) {
  if (room.round.phase !== 'calling') return;
  room.round.attempts.pop();
  pushState(room);
}

/* settle: result is an option id, or a number for measured challenges */
function settle(room, result) {
  const spec = room.spec;
  if (!spec) return;
  if (!['open', 'locked', 'calling'].includes(room.round.phase)) return;
  clearTimeout(room.round.timer);

  const bettors = [...room.round.bets.entries()];
  const pot = round2(stakedTotal(room) + room.game.rollover);

  /* winners are counted per winning DOLLAR, so backing three outcomes costs
     three and pays on the one that lands. Spread wide, win often, win small. */
  let winners = [];          // spectator ids with at least one winning stake
  let winningStakes = 0;     // dollars sitting on the correct outcome

  if (isGuess(spec)) {
    const actual = Number(result);
    let pool = bettors.filter(([, v]) => Number(v) <= actual);
    if (spec.guessRule === 'closest') pool = bettors.slice();
    if (pool.length) {
      const score = v => spec.guessRule === 'closest'
        ? Math.abs(Number(v) - actual) : actual - Number(v);
      const best = Math.min(...pool.map(([, v]) => score(v)));
      winners = pool.filter(([, v]) => score(v) === best).map(([id]) => id);
      winningStakes = winners.length;
    }
  } else {
    bettors.forEach(([id, v]) => {
      if (picksOf(v).indexOf(result) > -1) { winners.push(id); winningStakes += 1; }
    });
  }

  /* everyone pays for every pick they made */
  bettors.forEach(([id, v]) => {
    const s = room.spectators.get(id);
    if (!s) return;
    const cost = (isGuess(spec) ? 1 : picksOf(v).length) * STAKE;
    s.staked = round2(s.staked + cost);
    s.net = round2(s.returned - s.staked);
  });

  const payouts = {};
  if (winningStakes > 0) {
    const each = Math.floor((pot / winningStakes) * 100) / 100;
    let handed = 0;
    winners.forEach((id, i) => {
      const amt = i === winners.length - 1 ? round2(pot - handed) : each;
      handed = round2(handed + amt);
      payouts[id] = round2((payouts[id] || 0) + amt);
      const s = room.spectators.get(id);
      if (s) {
        s.returned = round2(s.returned + amt);
        s.net = round2(s.returned - s.staked);
        s.wins += 1; s.streak += 1;
        s.best = Math.max(s.best, s.streak);
      }
    });
    room.game.rollover = 0;
  } else {
    room.game.rollover = pot;      /* nobody called it - the pot rides */
  }
  room.spectators.forEach((s, id) => { if (!winners.includes(id)) s.streak = 0; });

  room.round.phase = 'revealed';
  room.round.result = result;
  room.round.pot = pot;
  room.game.roundsDone += 1;

  const outcomes = [];
  room.spectators.forEach((s, id) => {
    const bet = room.round.bets.has(id) ? room.round.bets.get(id) : null;
    const cost = (isGuess(spec) ? (bet != null ? 1 : 0) : picksOf(bet).length) * STAKE;
    outcomes.push({
      id, bet, won: winners.includes(id),
      staked: round2(cost),
      payout: round2(payouts[id] || 0),
      delta: round2((payouts[id] || 0) - cost),
      net: round2(s.net)
    });
  });

  broadcast(room, {
    t: 'result', result, pot: round2(pot), winners: winners.length, winningStakes,
    rollover: round2(room.game.rollover), attempts: room.round.attempts, outcomes
  });

  if (room.game.roundsDone >= room.game.totalRounds) setTimeout(() => endGame(room), 400);
  else pushState(room);
}

function endGame(room) {
  room.round.phase = 'gameover';
  room.game.active = false;
  const final = [...room.spectators.entries()]
    .map(([id, s]) => ({ id, name: s.name, net: round2(s.net), wins: s.wins, best: s.best }))
    .sort((a, b) => b.net - a.net || b.wins - a.wins);
  broadcast(room, {
    t: 'game_over', rounds: room.game.roundsDone,
    unclaimed: round2(room.game.rollover), final
  });
  pushState(room);
}

/* ------------------------------------------------------------------ */
/* sockets                                                             */
/* ------------------------------------------------------------------ */

wss.on('connection', (ws) => {
  let room = null, role = null, myId = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', async (raw) => {
    let m; try { m = JSON.parse(raw); } catch (_) { return; }

    if (m.t === 'join') {
      const code = String(m.room || 'MAIN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'MAIN';
      room = getRoom(code);
      role = m.role === 'creator' ? 'creator' : 'spectator';
      myId = 'u' + (nextId++);

      if (role === 'creator') {
        if (room.creator && room.creator.readyState === 1) {
          send(ws, { t: 'error', code: 'creator_taken',
                     message: 'Someone is already hosting this room. Join as a spectator or use a different code.' });
          return;
        }
        room.creator = ws;
        send(ws, { t: 'joined', id: myId, role, room: code, presets: PRESETS.map(p => ({
          id: p.id, name: p.name, blurb: p.blurb, icon: p.icon })), ai: llm.available() });
        room.spectators.forEach((_s, id) => send(ws, { t: 'peer_join', id }));
      } else {
        const name = String(m.name || '').trim().slice(0, 18) || ('viewer' + myId.slice(1));
        room.spectators.set(myId, newPlayer(ws, name));
        send(ws, { t: 'joined', id: myId, role, room: code, ai: llm.available() });
        send(room.creator, { t: 'peer_join', id: myId });
      }
      pushState(room);
      return;
    }
    if (!room) return;

    if (role === 'creator') {
      if (m.t === 'set_challenge') return void setChallenge(room, m);
      if (m.t === 'start_game')   return startGame(room, m.rounds);
      if (m.t === 'set_multi') {
        if (!room.spec) return;
        const pool = entrants(room.spec).length || 1;
        room.spec.multiPick = !!m.on;
        room.spec.maxPicks = m.on ? pool : 1;
        return pushState(room);
      }
      if (m.t === 'open')         return openRound(room, m.lockSeconds);
      if (m.t === 'lock')         return lockNow(room);
      if (m.t === 'attempt')      return callAttempt(room, m.hit);
      if (m.t === 'undo')         return undoAttempt(room);
      if (m.t === 'end_game')     return endGame(room);
      if (m.t === 'reveal') {
        const spec = room.spec; if (!spec) return;
        if (isGuess(spec)) {
          const v = Number(m.value);
          if (!isFinite(v)) return;
          return settle(room, Math.max(spec.minValue, Math.min(spec.maxValue, v)));
        }
        if (!entrants(spec).some(e => e.id === m.option)) return;
        return settle(room, m.option);
      }
    }

    if (role === 'spectator' && m.t === 'bet') {
      if (room.round.phase !== 'open' || !room.spec) return;
      if (isGuess(room.spec)) {
        const v = Number(m.value);
        if (!isFinite(v)) return;
        room.round.bets.set(myId, Math.max(room.spec.minValue, Math.min(room.spec.maxValue, v)));
      } else {
        const list = entrants(room.spec);
        const asked = Array.isArray(m.options) ? m.options : [m.option];
        const picks = [];
        asked.forEach(o => {
          if (list.some(e => e.id === o) && picks.indexOf(o) < 0) picks.push(o);
        });
        if (!picks.length) { room.round.bets.delete(myId); pushState(room); return; }
        const cap = room.spec.multiPick ? room.spec.maxPicks : 1;
        room.round.bets.set(myId, picks.slice(0, cap));
      }
      pushState(room);
      return;
    }

    if (m.t === 'chat') {
      const text = String(m.text || '').trim().slice(0, 140);
      if (!text) return;
      const now = Date.now();
      if (ws._lastChat && now - ws._lastChat < 400) return;   /* light flood guard */
      ws._lastChat = now;
      const who = role === 'creator' ? 'host' : (room.spectators.get(myId) || {}).name || 'viewer';
      broadcast(room, { t: 'chat', id: myId, name: who, role, text });
      return;
    }

    if (m.t === 'signal') {
      if (role === 'creator') {
        const s = room.spectators.get(m.to);
        if (s) send(s.ws, { t: 'signal', from: 'creator', data: m.data });
      } else {
        send(room.creator, { t: 'signal', from: myId, data: m.data });
      }
    }
  });

  ws.on('close', () => {
    if (!room) return;
    if (role === 'creator' && room.creator === ws) {
      room.creator = null;
      clearTimeout(room.round.timer);
      if (['open', 'locked', 'calling'].includes(room.round.phase)) room.round.phase = 'lobby';
      broadcast(room, { t: 'creator_left' });
    } else if (role === 'spectator') {
      room.spectators.delete(myId);
      send(room.creator, { t: 'peer_left', id: myId });
      room.round.bets.delete(myId);
    }
    pushState(room);
    if (!room.creator && room.spectators.size === 0) {
      clearTimeout(room.round.timer);
      rooms.delete(room.code);
    }
  });
});

setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    try { ws.ping(); } catch (_) {}
  });
}, 30000);

server.listen(PORT, () => {
  console.log('Call It live on :' + PORT);
  console.log('  node    ' + process.version + (typeof fetch === 'function' ? '' : '  !! no global fetch - AI calls will fail'));
  console.log('  ai      ' + (llm.available() ? 'on, model ' + llm.MODEL : 'OFF - set ANTHROPIC_API_KEY'));
});
