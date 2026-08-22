'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;

const STAKE = 1;            /* every bet costs $1 */

const FACTIONS = [
  { id: 'augencore', name: 'Augencore', color: '#FF7A2F' },
  { id: 'earthen',   name: 'Earthen',   color: '#5CE08A' },
  { id: 'kathari',   name: 'Kathari',   color: '#4AC8FF' },
  { id: 'marcolian', name: 'Marcolian', color: '#FF4A5E' },
  { id: 'shroud',    name: 'The Shroud', color: '#B47CFF' }
];

const app = express();
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.get('/healthz', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get('/api/config', (_req, res) => res.json({ factions: FACTIONS }));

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
    creator: null,                 // ws
    spectators: new Map(),         // id -> player record
    game: {
      active: false,
      totalRounds: 5,
      roundsDone: 0,
      rollover: 0                  // an unclaimed pot rides into the next round
    },
    round: {
      n: 0,
      phase: 'lobby',              // lobby | open | locked | revealed | gameover
      endsAt: 0,
      lockSeconds: 12,
      bets: new Map(),             // spectatorId -> factionId
      result: null,
      pot: 0,
      payouts: {},                 // spectatorId -> dollars returned
      timer: null
    }
  };
}

function getRoom(code) {
  if (!rooms.has(code)) rooms.set(code, makeRoom(code));
  return rooms.get(code);
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) {
    try { ws.send(JSON.stringify(msg)); } catch (_) {}
  }
}

function broadcast(room, msg) {
  send(room.creator, msg);
  room.spectators.forEach(s => send(s.ws, msg));
}

/* what everyone is allowed to see */
function publicState(room) {
  const tally = {};
  FACTIONS.forEach(f => { tally[f.id] = 0; });
  room.round.bets.forEach(fid => { if (tally[fid] != null) tally[fid]++; });

  const livePot = room.round.phase === 'open' || room.round.phase === 'locked'
    ? room.round.bets.size * STAKE + room.game.rollover
    : room.round.pot;

  return {
    t: 'state',
    room: room.code,
    creatorOnline: !!room.creator,
    stake: STAKE,
    game: {
      active: room.game.active,
      totalRounds: room.game.totalRounds,
      roundsDone: room.game.roundsDone,
      rollover: round2(room.game.rollover)
    },
    round: room.round.n,
    phase: room.round.phase,
    endsAt: room.round.endsAt,
    lockSeconds: room.round.lockSeconds,
    result: room.round.result,
    betCount: room.round.bets.size,
    pot: round2(livePot),
    tally,
    board: [...room.spectators.entries()]
      .map(([id, s]) => ({
        id, name: s.name, net: round2(s.net), staked: round2(s.staked),
        returned: round2(s.returned), wins: s.wins, streak: s.streak,
        bet: room.round.bets.get(id) || null
      }))
      .sort((a, b) => b.net - a.net || b.wins - a.wins)
      .slice(0, 30),
    viewers: room.spectators.size
  };
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

function newPlayer(ws, name) {
  return { ws, name, streak: 0, best: 0, wins: 0, staked: 0, returned: 0, net: 0 };
}

function pushState(room) { broadcast(room, publicState(room)); }

/* ------------------------------------------------------------------ */
/* round flow                                                          */
/* ------------------------------------------------------------------ */

function startGame(room, rounds) {
  clearTimeout(room.round.timer);
  room.game.active = true;
  room.game.totalRounds = Math.max(1, Math.min(50, Number(rounds) || 5));
  room.game.roundsDone = 0;
  room.game.rollover = 0;
  room.spectators.forEach(s => {
    s.streak = 0; s.best = 0; s.wins = 0; s.staked = 0; s.returned = 0; s.net = 0;
  });
  room.round.n = 0;
  room.round.phase = 'lobby';
  room.round.result = null;
  room.round.pot = 0;
  room.round.payouts = {};
  room.round.bets = new Map();
  broadcast(room, { t: 'game_start', totalRounds: room.game.totalRounds });
  pushState(room);
}

function openRound(room, lockSeconds) {
  if (!room.game.active) return;
  if (room.game.roundsDone >= room.game.totalRounds) return;
  clearTimeout(room.round.timer);
  room.round.n = room.game.roundsDone + 1;
  room.round.phase = 'open';
  room.round.lockSeconds = Math.max(3, Math.min(60, Number(lockSeconds) || 12));
  room.round.endsAt = Date.now() + room.round.lockSeconds * 1000;
  room.round.bets = new Map();
  room.round.result = null;
  room.round.payouts = {};
  pushState(room);

  room.round.timer = setTimeout(() => {
    if (room.round.phase !== 'open') return;
    room.round.phase = 'locked';
    pushState(room);
  }, room.round.lockSeconds * 1000);
}

function lockNow(room) {
  if (room.round.phase !== 'open') return;
  clearTimeout(room.round.timer);
  room.round.phase = 'locked';
  pushState(room);
}

function reveal(room, factionId) {
  if (!FACTIONS.some(f => f.id === factionId)) return;
  if (room.round.phase !== 'open' && room.round.phase !== 'locked') return;
  clearTimeout(room.round.timer);

  /* everyone who bet put a dollar in; correct callers split the whole pot */
  const bettors = [...room.round.bets.entries()];
  const pot = round2(bettors.length * STAKE + room.game.rollover);
  const winners = bettors.filter(([, fid]) => fid === factionId).map(([id]) => id);

  bettors.forEach(([id]) => {
    const s = room.spectators.get(id);
    if (s) { s.staked = round2(s.staked + STAKE); s.net = round2(s.returned - s.staked); }
  });

  const payouts = {};
  if (winners.length) {
    const each = Math.floor((pot / winners.length) * 100) / 100;
    let handed = 0;
    winners.forEach((id, i) => {
      /* the last winner absorbs the rounding remainder so the pot balances exactly */
      const amt = i === winners.length - 1 ? round2(pot - handed) : each;
      handed = round2(handed + amt);
      payouts[id] = amt;
      const s = room.spectators.get(id);
      if (s) {
        s.returned = round2(s.returned + amt);
        s.net = round2(s.returned - s.staked);
        s.wins += 1;
        s.streak += 1;
        s.best = Math.max(s.best, s.streak);
      }
    });
    room.game.rollover = 0;
  } else {
    /* nobody called it - the pot rides into the next card */
    room.game.rollover = pot;
  }

  room.spectators.forEach((s, id) => {
    if (!winners.includes(id)) s.streak = 0;
  });

  room.round.phase = 'revealed';
  room.round.result = factionId;
  room.round.pot = pot;
  room.round.payouts = payouts;
  room.game.roundsDone += 1;

  const outcomes = [];
  room.spectators.forEach((s, id) => {
    const bet = room.round.bets.get(id) || null;
    outcomes.push({
      id, bet, won: winners.includes(id),
      staked: bet ? STAKE : 0,
      payout: round2(payouts[id] || 0),
      delta: round2((payouts[id] || 0) - (bet ? STAKE : 0)),
      net: round2(s.net)
    });
  });

  broadcast(room, {
    t: 'result', result: factionId, pot: round2(pot),
    winners: winners.length, rollover: round2(room.game.rollover), outcomes
  });

  if (room.game.roundsDone >= room.game.totalRounds) {
    setTimeout(() => endGame(room), 400);
  } else {
    pushState(room);
  }
}

function endGame(room) {
  room.round.phase = 'gameover';
  room.game.active = false;
  const final = [...room.spectators.entries()]
    .map(([id, s]) => ({ id, name: s.name, net: round2(s.net), staked: round2(s.staked),
                         returned: round2(s.returned), wins: s.wins, best: s.best }))
    .sort((a, b) => b.net - a.net || b.wins - a.wins);
  broadcast(room, {
    t: 'game_over',
    rounds: room.game.roundsDone,
    unclaimed: round2(room.game.rollover),
    final
  });
  pushState(room);
}

/* ------------------------------------------------------------------ */
/* sockets                                                             */
/* ------------------------------------------------------------------ */

wss.on('connection', (ws) => {
  let room = null;
  let role = null;
  let myId = null;

  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch (_) { return; }

    /* --- join --- */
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
        ws._id = myId;
        send(ws, { t: 'joined', id: myId, role, room: code, factions: FACTIONS });
        /* tell the creator who is already watching so it can offer them video */
        room.spectators.forEach((_s, id) => send(ws, { t: 'peer_join', id }));
      } else {
        const name = String(m.name || '').trim().slice(0, 18) || ('viewer' + myId.slice(1));
        room.spectators.set(myId, newPlayer(ws, name));
        ws._id = myId;
        send(ws, { t: 'joined', id: myId, role, room: code, factions: FACTIONS });
        send(room.creator, { t: 'peer_join', id: myId });
      }
      pushState(room);
      return;
    }

    if (!room) return;

    /* --- creator controls --- */
    if (role === 'creator') {
      if (m.t === 'start_game') return startGame(room, m.rounds);
      if (m.t === 'open')       return openRound(room, m.lockSeconds);
      if (m.t === 'lock')       return lockNow(room);
      if (m.t === 'reveal')     return reveal(room, m.faction);
      if (m.t === 'end_game')   return endGame(room);
    }

    /* --- spectator bet --- */
    if (role === 'spectator' && m.t === 'bet') {
      if (room.round.phase !== 'open') return;
      if (!FACTIONS.some(f => f.id === m.faction)) return;
      room.round.bets.set(myId, m.faction);
      pushState(room);
      return;
    }

    /* --- webrtc signalling relay --- */
    if (m.t === 'signal') {
      const target = m.to;
      if (role === 'creator') {
        const s = room.spectators.get(target);
        if (s) send(s.ws, { t: 'signal', from: 'creator', data: m.data });
      } else {
        send(room.creator, { t: 'signal', from: myId, data: m.data });
      }
      return;
    }
  });

  ws.on('close', () => {
    if (!room) return;
    if (role === 'creator' && room.creator === ws) {
      room.creator = null;
      clearTimeout(room.round.timer);
      if (room.round.phase === 'open' || room.round.phase === 'locked') room.round.phase = 'lobby';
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

/* drop dead sockets so phones that sleep don't linger in the leaderboard */
setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    try { ws.ping(); } catch (_) {}
  });
}, 30000);

server.listen(PORT, () => {
  console.log('Call It live running on :' + PORT);
});
