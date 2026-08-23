'use strict';
(function () {

var $ = function (id) { return document.getElementById(id); };
var ws = null, myId = null, myRole = null;
var PRESETS = [], AI_ON = false;
var st = null, myBet = null, myPicks = [], tickTimer = null, chosenPreset = null;

var ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };
var peers = {}, viewerPC = null, localStream = null;

/* ---------------------------------------------------------------- */
/* helpers                                                           */
/* ---------------------------------------------------------------- */

function esc(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}
function money(n) {
  n = Number(n) || 0;
  return (n < 0 ? '-' : '') + '$' + Math.abs(n).toFixed(2).replace(/\.00$/, '');
}
function signed(n) { n = Number(n) || 0; return (n > 0 ? '+' : '') + money(n); }
function col(c) { return c && c.charAt(0) === '-' ? 'var(' + c + ')' : c; }
function fmt(v) { return v == null ? '--' : Number(v).toFixed((st && st.spec && st.spec.decimals) || 0); }
function entrants() {
  if (!st || !st.spec) return [];
  return st.spec.contenders.length ? st.spec.contenders : st.spec.options;
}
function isGuess() {
  var s = st && st.spec;
  return s && s.layout === 'measure' && (s.guessRule === 'closest_under' || s.guessRule === 'closest');
}
function labelOf(e) { return e.name || e.label; }
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

/* ---------------------------------------------------------------- */
/* join                                                              */
/* ---------------------------------------------------------------- */

var qs = new URLSearchParams(location.search);
if (qs.get('room')) $('inRoom').value = qs.get('room').toUpperCase();
try { if (localStorage.getItem('callit_name')) $('inName').value = localStorage.getItem('callit_name'); } catch (e) {}

function show(id) {
  ['landing', 'creator', 'spectator'].forEach(function (s) {
    $(s).className = 'screen' + (s === id ? ' on' : '');
  });
}
$('goSpec').addEventListener('click', function () { join('spectator'); });
$('goCreator').addEventListener('click', function () { join('creator'); });

function join(role) {
  var room = ($('inRoom').value || 'MAIN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'MAIN';
  var name = ($('inName').value || '').trim().slice(0, 18);
  if (role === 'spectator' && !name) { $('landErr').textContent = 'Pick a name so people can see you on the board.'; return; }
  try { localStorage.setItem('callit_name', name); } catch (e) {}
  $('landErr').textContent = '';

  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  ws.onopen = function () { send({ t: 'join', room: room, role: role, name: name }); };
  ws.onmessage = function (ev) {
    var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'error')        { $('landErr').textContent = m.message; try { ws.close(); } catch (e) {} return; }
    if (m.t === 'joined')       return onJoined(m);
    if (m.t === 'state')        return onState(m);
    if (m.t === 'result')       return onResult(m);
    if (m.t === 'game_over')    return onGameOver(m);
    if (m.t === 'spec_note')    { $('cSetupNote').innerHTML = esc(m.note); return; }
    if (m.t === 'challenge_set' || m.t === 'game_start') {
      if (myRole === 'creator') $('cFinal').innerHTML = '';
      else { $('sFinal').innerHTML = ''; $('sResult').innerHTML = ''; }
      return;
    }
    if (m.t === 'chat')        return onChat(m);
    if (m.t === 'peer_join')    return onPeerJoin(m.id);
    if (m.t === 'peer_left')    return onPeerLeft(m.id);
    if (m.t === 'signal')       return onSignal(m);
    if (m.t === 'creator_left' && myRole === 'spectator') {
      $('sNoFeed').style.display = 'grid';
      $('sNoFeed').textContent = 'The creator dropped. Waiting for them to come back…';
      $('camRemote').srcObject = null;
    }
  };
  ws.onclose = function () {
    var h = myRole === 'creator' ? $('cHint') : $('sHint');
    if (h) h.innerHTML = 'Disconnected. <b>Reload</b> to rejoin.';
  };
}

function onJoined(m) {
  myId = m.id; myRole = m.role; AI_ON = !!m.ai;
  if (myRole === 'creator') {
    PRESETS = m.presets || [];
    show('creator');
    $('cRoom').textContent = m.room;
    $('cRoomName').textContent = ($('inName').value || 'your room').trim();
    $('shareUrl').textContent = location.origin + '/?room=' + m.room;
    renderPresets();
    applyAiState();
    startCamera();
  } else {
    show('spectator');
    $('sRoom').textContent = m.room;
    $('sName').textContent = ($('inName').value || 'you').trim();
    $('sAv').textContent = ($('inName').value || 'y').trim().charAt(0).toUpperCase();
  }
  clearInterval(tickTimer);
  tickTimer = setInterval(paintClock, 100);
}

/* ---------------------------------------------------------------- */
/* creator: setup                                                    */
/* ---------------------------------------------------------------- */

function renderPresets() {
  $('cPresets').innerHTML = PRESETS.map(function (p) {
    return '<button class="preset" data-id="' + p.id + '">' +
      '<span class="ic">' + p.icon + '</span><span class="tx">' +
      '<span class="pn">' + esc(p.name) + '</span>' +
      '<span class="pb">' + esc(p.blurb) + '</span></span></button>';
  }).join('');
  Array.prototype.forEach.call($('cPresets').children, function (b) {
    b.addEventListener('click', function () {
      chosenPreset = b.dataset.id;
      Array.prototype.forEach.call($('cPresets').children, function (x) {
        x.className = 'preset' + (x === b ? ' on' : '');
      });
      send({ t: 'set_challenge', presetId: chosenPreset });
    });
  });
}

function applyAiState() {
  var box = $('cUseAI');
  if (!box) return;
  box.disabled = !AI_ON;
  box.checked = AI_ON;                     /* on by default the moment a key exists */
  box.parentNode.lastChild.textContent = AI_ON
    ? ' Let AI work out the rules'
    : ' AI off — no ANTHROPIC_API_KEY on the server';
}

$('cMake').addEventListener('click', function () {
  var text = $('cDesc').value.trim();
  if (!text) { $('cSetupNote').textContent = 'Describe the challenge, or tap a format above.'; return; }
  chosenPreset = null;
  Array.prototype.forEach.call($('cPresets').children, function (x) { x.className = 'preset'; });
  $('cSetupNote').innerHTML = '<b>Working it out…</b>';
  send({ t: 'set_challenge', text: text, useAI: $('cUseAI').checked });
});
$('cChange').addEventListener('click', function () { creatorView = 'setup'; paint(); });
$('cStart').addEventListener('click', function () { send({ t: 'start_game', rounds: Number($('inRounds').value) || 5 }); });
$('cMulti').addEventListener('change', function () { send({ t: 'set_multi', on: this.checked }); });
$('cOpen').addEventListener('click', function () { send({ t: 'open' }); });
$('cLock').addEventListener('click', function () { send({ t: 'lock' }); });
$('cEnd').addEventListener('click', function () { send({ t: 'end_game' }); });
$('copyUrl').addEventListener('click', function () {
  var b = this;
  if (navigator.clipboard) navigator.clipboard.writeText($('shareUrl').textContent).catch(function () {});
  b.textContent = 'COPIED'; setTimeout(function () { b.textContent = 'COPY'; }, 1400);
});

var creatorView = 'setup';

/* ---------------------------------------------------------------- */
/* state                                                             */
/* ---------------------------------------------------------------- */

var PHASE = { setup: 'No challenge', lobby: 'Ready', open: 'Betting open',
  locked: 'Locked', calling: 'Calling it', revealed: 'Result', gameover: 'Game over' };

function onState(m) {
  var prevRound = st ? st.round : 0;
  if (typeof m.ai === 'boolean' && m.ai !== AI_ON) { AI_ON = m.ai; applyAiState(); }
  st = m;
  if (m.round !== prevRound || m.phase === 'lobby') { myBet = null; myPicks = []; }
  if (m.spec && creatorView === 'setup' && m.phase !== 'setup') creatorView = 'lobby';
  if (!m.spec) creatorView = 'setup';
  paint();
}

function paint() {
  if (!st) return;
  var m = st, spec = m.spec;

  var potEl = myRole === 'creator' ? $('cPot') : $('sPot');
  if (potEl) {
    if (m.pot > 0 && ['open', 'locked', 'calling', 'revealed'].indexOf(m.phase) > -1) {
      potEl.textContent = 'POT ' + money(m.pot);
      potEl.className = 'pot' + (m.game.rollover > 0 && m.phase !== 'revealed' ? ' roll' : '');
    } else if (m.game.rollover > 0) {
      potEl.textContent = money(m.game.rollover) + ' RIDING'; potEl.className = 'pot roll';
    } else { potEl.textContent = ''; potEl.className = 'pot'; }
  }

  var word = (m.phase === 'lobby' && m.game.active) ? 'Ready' : (PHASE[m.phase] || 'Waiting');
  var label = m.game.active
    ? ('Round ' + Math.min(m.game.roundsDone + (m.phase === 'revealed' ? 0 : 1), m.game.totalRounds) +
       ' of ' + m.game.totalRounds + ' · ' + word)
    : word;

  if (myRole === 'creator') paintCreator(m, spec, label);
  else paintSpectator(m, spec, label);
  paintClock();
}

var LAYOUT_ICON = { multi_choice: '🃏', binary: '🪙', head_to_head: '⚔️',
  multi_contender: '💪', race: '🏁', attempt_run: '🎯', measure: '📏' };

function specLineHtml(spec) {
  return '<span class="thumb">' + (LAYOUT_ICON[spec.layout] || '🎲') + '</span>' +
    '<span class="tx"><b>' + esc(spec.title) + '</b><s>' + esc(spec.subtitle) + '</s></span>';
}

function paintCreator(m, spec, label) {
  $('cViewers').textContent = m.viewers;
  $('cPhase').textContent = label;
  $('cLive').style.display = 'flex';

  var over = m.phase === 'gameover';
  var setup = creatorView === 'setup' || !spec;
  var lobby = !setup && !over && !m.game.active;
  var play = !setup && !over && m.game.active;

  $('cSetup').style.display = setup ? 'flex' : 'none';
  $('cLobby').style.display = lobby ? 'flex' : 'none';
  $('cPlay').style.display  = play ? 'flex' : 'none';
  $('cFinal').style.display = over ? 'flex' : 'none';

  if (lobby) {
    var who = entrants().map(function (e) {
      return '<span style="color:' + col(e.color) + '">' + esc(labelOf(e)) + '</span>';
    }).join(' · ');
    var src = { known: 'known format', preset: 'preset', claude: 'read by AI', rules: 'rules engine' }[spec.origin] || spec.origin;
    $('cSpecCard').innerHTML = '<b>' + esc(spec.title) + '</b><s>' + esc(spec.subtitle) + '</s>' +
      '<em>' + (isGuess() ? ('viewers type a number in ' + esc(spec.unitLabel)) : who) +
      ' &nbsp;·&nbsp; ' + esc(src) + '</em>';
    $('cPlayers').innerHTML = m.board.length
      ? m.board.map(function (r) { return '<span>' + esc(r.name) + '</span>'; }).join('')
      : '<span class="none">nobody has joined yet</span>';
    /* deliberately enabled with an empty room - you need to be able to rehearse alone */
    $('cStart').disabled = false;
    $('cStart').textContent = m.board.length ? 'Start game' : 'Start solo (debug)';
    var mp = $('cMulti');
    if (mp) {
      mp.checked = !!spec.multiPick;
      mp.parentNode.lastChild.textContent = spec.multiPick
        ? ' Viewers can back several — $1 each'
        : ' Viewers pick one';
    }
  }

  if (play) {
    $('cSpecLine').innerHTML = specLineHtml(spec);
    $('cOpen').disabled = !(m.phase === 'lobby' || m.phase === 'revealed');
    $('cOpen').textContent = m.game.roundsDone === 0 ? 'Open betting' : 'Next round';
    $('cLock').disabled = m.phase !== 'open';
    renderCreatorControls(m, spec);
    $('cHint').innerHTML = m.phase === 'open'
      ? '<b>' + m.betCount + '</b> of ' + m.viewers + ' in · pot ' + money(m.pot) + '.'
      : (m.phase === 'locked' || m.phase === 'calling')
      ? 'Bets locked, pot ' + money(m.pot) + '. Call what happened.'
      : m.phase === 'revealed'
      ? (m.game.roundsDone >= m.game.totalRounds ? 'Last round done.' : 'Pushed. Open the next round.')
      : 'Open betting, then call what happened.';
  }
}

function renderCreatorControls(m, spec) {
  var host = $('cControls');
  var canCall = m.phase === 'locked' || m.phase === 'calling' || m.phase === 'open';
  if (!canCall) { host.innerHTML = ''; return; }

  if (spec.layout === 'attempt_run') {
    var hits = (m.attempts || []).filter(Boolean).length;
    var pips = '';
    for (var i = 0; i < spec.attempts; i++) {
      var r = (m.attempts || [])[i];
      pips += '<span class="pip' + (r === true ? ' hit' : (r === false ? ' miss' : '')) + '">' +
              (r === true ? '✓' : (r === false ? '✕' : '')) + '</span>';
    }
    host.innerHTML = '<div class="runline"><span class="who">' + esc(spec.performer) + '</span>' +
      '<span class="cnt">' + hits + '/' + spec.successTarget + '</span></div>' +
      '<div class="pips">' + pips + '</div>' +
      '<div class="btnrow"><button class="btn hit" id="bHit">' + esc(spec.hitLabel) + '</button>' +
      '<button class="btn miss" id="bMiss">' + esc(spec.missLabel) + '</button></div>' +
      ((m.attempts || []).length ? '<button class="btn ghost" id="bUndo">Undo last</button>' : '');
    $('bHit').addEventListener('click', function () { send({ t: 'attempt', hit: true }); });
    $('bMiss').addEventListener('click', function () { send({ t: 'attempt', hit: false }); });
    if ($('bUndo')) $('bUndo').addEventListener('click', function () { send({ t: 'undo' }); });
    return;
  }

  if (isGuess()) {
    var mid = Math.round(((spec.minValue + spec.maxValue) / 2) / spec.step) * spec.step;
    host.innerHTML = '<div class="numbox">' +
      '<div class="big"><input type="number" id="mNum" min="' + spec.minValue + '" max="' + spec.maxValue +
      '" step="' + spec.step + '" value="' + fmt(mid) + '"><span>' + esc(spec.unit) + '</span></div>' +
      '<input type="range" id="mRange" min="' + spec.minValue + '" max="' + spec.maxValue +
      '" step="' + spec.step + '" value="' + mid + '">' +
      '<div class="note" id="mNote"></div>' +
      '<button class="btn primary" id="mRec"></button></div>';
    var num = $('mNum'), rng = $('mRange'), note = $('mNote'), rec = $('mRec');
    function sync(v, from) {
      v = Math.max(spec.minValue, Math.min(spec.maxValue, Number(v) || 0));
      if (from !== 'num') num.value = fmt(v);
      if (from !== 'rng') rng.value = v;
      var under = (m.guesses || []).filter(function (g) { return Number(g) <= v; }).length;
      note.textContent = (m.guesses || []).length
        ? (under + ' of ' + m.guesses.length + ' guesses stay under this') : 'no guesses in yet';
      rec.textContent = 'Record ' + fmt(v) + ' ' + spec.unit;
      rec.dataset.v = v;
    }
    rng.addEventListener('input', function () { sync(rng.value, 'rng'); });
    num.addEventListener('input', function () { sync(num.value, 'num'); });
    rec.addEventListener('click', function () { send({ t: 'reveal', value: Number(rec.dataset.v) }); });
    sync(mid, 'init');
    return;
  }

  host.innerHTML = '<div class="factions">' + entrants().map(function (e, i) {
    var last = entrants().length % 2 === 1 && i === entrants().length - 1;
    return '<button class="fbtn' + (last ? ' f5' : '') + '" data-o="' + e.id + '">' +
      '<span class="row"><span class="dot" style="background:' + col(e.color) + '"></span>' +
      '<span class="nm">' + esc(labelOf(e)) + '</span></span></button>';
  }).join('') + '</div>';
  Array.prototype.forEach.call(host.querySelectorAll('.fbtn'), function (b) {
    b.addEventListener('click', function () { send({ t: 'reveal', option: b.dataset.o }); });
  });
}

/* ---------------------------------------------------------------- */
/* spectator                                                         */
/* ---------------------------------------------------------------- */

function paintSpectator(m, spec, label) {
  $('sViewers').textContent = m.viewers;
  $('sPhase').textContent = label;
  $('sSpecLine').innerHTML = spec ? specLineHtml(spec) : '';

  var me = null, rank = '-';
  m.board.forEach(function (r, i) { if (r.id === myId) { me = r; rank = '#' + (i + 1); } });
  if (me) {
    $('sNet').textContent = signed(me.net);
    $('sNet').className = me.net > 0 ? 'up' : (me.net < 0 ? 'down' : '');
    $('sWins').textContent = me.wins;
    $('sRank').textContent = rank;
    if (me.bet != null) {
      if (Array.isArray(me.bet)) myPicks = me.bet.slice();
      else myBet = me.bet;
    }
  }

  var over = m.phase === 'gameover';
  $('sScore').style.display = over ? 'none' : 'flex';
  $('sBoard').style.display = over ? 'none' : 'flex';
  if (!over) paintBoard(m.board);
  if (m.phase !== 'revealed') $('sResult').innerHTML = '';
  if (!over) $('sFinal').innerHTML = '';

  renderBetArea(m, spec, over);

  $('sHint').innerHTML = !spec ? 'Waiting for the creator to set up a challenge.'
    : m.phase === 'open' ? betHint(m, spec)
    : (m.phase === 'locked' || m.phase === 'calling') ? 'Bets are in. Watch it play out.'
    : m.phase === 'revealed' ? (m.game.roundsDone >= m.game.totalRounds ? 'Tallying up…' : 'Next round coming up.')
    : over ? 'Game over.' : 'Waiting for the creator to start the game.';
}

function betHint(m, spec) {
  if (isGuess()) return myBet != null ? 'Locked in for $1.' : 'Type a number. $1 a go.';
  var n = spec.multiPick ? myPicks.length : (myBet != null ? 1 : 0);
  if (!n) return spec.multiPick
    ? 'Back as many as you like, <b>$1 each</b>. Winners split the pot.'
    : 'Pick before the clock runs out. <b>$1</b> a go.';
  return spec.multiPick
    ? ('<b>' + n + '</b> ' + (n === 1 ? 'pick' : 'picks') + ' · ' + money(n * (m.stake || 1)) + ' at risk.')
    : 'Locked in for $1.';
}

function renderBetArea(m, spec, over) {
  var host = $('sBet');
  if (!spec || over) { host.innerHTML = ''; return; }
  var open = m.phase === 'open';

  if (spec.layout === 'attempt_run' && (m.phase === 'calling' || m.phase === 'revealed')) {
    var pips = '';
    for (var i = 0; i < spec.attempts; i++) {
      var r = (m.attempts || [])[i];
      pips += '<span class="pip' + (r === true ? ' hit' : (r === false ? ' miss' : '')) + '">' +
              (r === true ? '✓' : (r === false ? '✕' : '')) + '</span>';
    }
    host.innerHTML = '<div class="pips">' + pips + '</div>';
    if (m.phase === 'calling') return;
  }

  if (isGuess()) {
    var spread = '';
    if ((m.guesses || []).length) {
      var span = spec.maxValue - spec.minValue || 1;
      spread = '<div class="spread">' + m.guesses.map(function (g) {
        return '<i style="left:' + (((g - spec.minValue) / span) * 100).toFixed(2) + '%"></i>';
      }).join('') +
      (m.phase === 'revealed' && m.result != null
        ? '<span class="mk" style="left:' + (((m.result - spec.minValue) / span) * 100).toFixed(2) + '%"></span>' : '') +
      '<div class="ax"><span>' + fmt(spec.minValue) + spec.unit + '</span>' +
      '<span>' + m.guesses.length + ' in</span>' +
      '<span>' + fmt(spec.maxValue) + spec.unit + '</span></div></div>';
    }
    if (open && myBet == null) {
      var mid = Math.round(((spec.minValue + spec.maxValue) / 2) / spec.step) * spec.step;
      host.innerHTML = spread + '<div class="numbox">' +
        '<div class="big"><input type="number" id="gNum" min="' + spec.minValue + '" max="' + spec.maxValue +
        '" step="' + spec.step + '" value="' + fmt(mid) + '"><span>' + esc(spec.unit) + '</span></div>' +
        '<input type="range" id="gRange" min="' + spec.minValue + '" max="' + spec.maxValue +
        '" step="' + spec.step + '" value="' + mid + '">' +
        '<button class="btn primary" id="gLock">Lock in $1</button></div>';
      var n = $('gNum'), r2 = $('gRange');
      n.addEventListener('input', function () { r2.value = n.value; });
      r2.addEventListener('input', function () { n.value = fmt(r2.value); });
      $('gLock').addEventListener('click', function () {
        myBet = Number(n.value);
        send({ t: 'bet', value: myBet });
      });
    } else {
      host.innerHTML = spread + (myBet != null
        ? '<div class="numbox"><div class="note">Your guess</div><div class="big"><b style="font-family:Archivo Black;font-size:25px">' +
          fmt(myBet) + '</b><span>' + esc(spec.unit) + '</span></div></div>' : '');
    }
    return;
  }

  var list = entrants();
  var multi = !!spec.multiPick;
  var chosen = multi ? myPicks : (myBet == null ? [] : [myBet]);
  var totalStakes = m.stakedTotal ? Math.round(m.stakedTotal / (m.stake || 1)) : 0;
  var grid = list.length > 6 ? ' wide' : '';

  host.innerHTML =
    (multi && open
      ? '<div class="multibar"><span>Tap as many as you like &middot; $1 each</span>' +
        '<b id="myStake">' + money(chosen.length * (m.stake || 1)) + '</b></div>'
      : '') +
    '<div class="factions' + grid + '">' + list.map(function (e, i) {
      var last = !grid && list.length % 2 === 1 && i === list.length - 1;
      var count = (m.tally && m.tally[e.id]) || 0;
      var pct = totalStakes ? Math.round((count / totalStakes) * 100) : 0;
      var cls = 'fbtn' + (last ? ' f5' : '') + (chosen.indexOf(e.id) > -1 ? ' mine' : '');
      if (m.phase === 'revealed') cls += (m.result === e.id ? ' won' : ' dim');
      return '<button class="' + cls + '" data-o="' + e.id + '"' + (open ? '' : ' disabled') + '>' +
        '<span class="bar" style="width:' + pct + '%;background:' + col(e.color) + '"></span>' +
        '<span class="row"><span class="dot" style="background:' + col(e.color) + '"></span>' +
        '<span class="nm">' + esc(labelOf(e)) + '</span>' +
        '<span class="ct">' + (totalStakes ? pct + '%' : '') + '</span></span></button>';
    }).join('') + '</div>';

  if (open) {
    Array.prototype.forEach.call(host.querySelectorAll('.fbtn'), function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.o;
        if (multi) {
          var at = myPicks.indexOf(id);
          if (at > -1) myPicks.splice(at, 1);
          else if (myPicks.length < (spec.maxPicks || list.length)) myPicks.push(id);
          send({ t: 'bet', options: myPicks });
        } else {
          myBet = id;
          send({ t: 'bet', option: myBet });
        }
        paint();
      });
    });
  }
}

function paintBoard(board) {
  $('sBoard').innerHTML = board.map(function (r, i) {
    var cls = r.net > 0 ? 'up' : (r.net < 0 ? 'down' : '');
    return '<div class="' + (r.id === myId ? 'me' : '') + '">' +
      '<span class="rk">' + (i + 1) + '</span><span class="nm">' + esc(r.name) + '</span>' +
      '<span class="sk">' + (r.streak > 1 ? ('×' + r.streak) : '') + '</span>' +
      '<span class="net ' + cls + '">' + signed(r.net) + '</span></div>';
  }).join('');
}

function paintClock() {
  var el = myRole === 'creator' ? $('cClock') : $('sClock');
  if (!el || !st) return;
  if (st.phase !== 'open') { el.textContent = ''; return; }
  var left = Math.max(0, (st.endsAt - Date.now()) / 1000);
  el.textContent = left.toFixed(1) + 's';
  el.className = 'clock' + (left <= 3 ? ' hot' : '');
}

function onResult(m) {
  if (myRole !== 'spectator' || !st || !st.spec) return;
  var spec = st.spec, mine = null;
  m.outcomes.forEach(function (o) { if (o.id === myId) mine = o; });

  var headline;
  if (isGuess()) headline = fmt(m.result) + ' ' + spec.unit;
  else {
    var f = entrants().filter(function (e) { return e.id === m.result; })[0];
    headline = f ? labelOf(f) : String(m.result);
  }
  var split = m.winners ? (m.winners === 1 ? 'took the pot' : 'split ' + money(m.pot) + ' ' + m.winners + ' ways') : '';
  var box = $('sResult');
  if (!mine || mine.bet == null) {
    box.innerHTML = '<div class="result neutral"><b>' + esc(headline) + '</b><span>' +
      (m.winners ? split : 'nobody called it — ' + money(m.rollover) + ' rides') + '</span></div>';
  } else if (mine.won) {
    var gain = mine.delta > 0
      ? ('you called it ' + signed(mine.delta) + (mine.staked > 1 ? ' on ' + money(mine.staked) : ''))
      : 'you called it · stake back';
    box.innerHTML = '<div class="result win"><b>' + esc(headline) + '</b><span>' +
      gain + ' · ' + split + '</span></div>';
  } else {
    box.innerHTML = '<div class="result lose"><b>' + esc(headline) + '</b><span>' +
      (m.winners ? money(-mine.staked) + ' · ' + split : 'nobody called it — ' + money(m.rollover) + ' rides') +
      '</span></div>';
  }
  if (navigator.vibrate) { try { navigator.vibrate(mine && mine.won ? [40, 60, 40] : 30); } catch (e) {} }
}

function onGameOver(m) {
  var champ = m.final[0];
  var rows = m.final.map(function (r, i) {
    return '<div class="' + (i === 0 ? 'win1' : '') + (r.id === myId ? ' me' : '') + '">' +
      '<span class="rk">' + (i + 1) + '</span><span class="nm">' + esc(r.name) + '</span>' +
      '<span class="w">' + r.wins + '/' + m.rounds + '</span>' +
      '<span class="net ' + (r.net > 0 ? 'up' : (r.net < 0 ? 'down' : '')) + '">' + signed(r.net) + '</span></div>';
  }).join('');
  var head = champ && champ.net > 0
    ? '<div class="champ"><b>' + esc(champ.name) + '</b><span>up ' + money(champ.net) + ' over ' + m.rounds + ' rounds</span></div>'
    : '<div class="champ"><b>No winner</b><span>nobody finished ahead</span></div>';
  var tail = m.unclaimed > 0 ? '<div class="tiny">' + money(m.unclaimed) + ' was never claimed.</div>' : '';
  var html = '<div class="final"><div class="ft">Final standings</div>' + head +
    '<div class="rows">' + rows + '</div>' + tail;

  if (myRole === 'creator') {
    $('cFinal').innerHTML = html + '<button class="btn primary" id="cAgain">Run it again</button>' +
      '<button class="btn ghost" id="cNewCh">New challenge</button></div>';
    $('cFinal').style.display = 'flex';
    $('cAgain').addEventListener('click', function () { send({ t: 'start_game', rounds: Number($('inRounds').value) || 5 }); });
    $('cNewCh').addEventListener('click', function () { creatorView = 'setup'; paint(); });
  } else {
    $('sFinal').innerHTML = html + '</div>';
    $('sResult').innerHTML = '';
  }
}

/* ---------------------------------------------------------------- */
/* chat - floats over the stream, oldest fades out the top           */
/* ---------------------------------------------------------------- */

var CHAT_HUES = ['#DEF141', '#4AC8FF', '#FF7A2F', '#B47CFF', '#5CE08A', '#FF4A5E'];
function hueFor(name) {
  var h = 0;
  for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return CHAT_HUES[h % CHAT_HUES.length];
}

function onChat(m) {
  var box = $(myRole === 'creator' ? 'cChat' : 'sChat');
  if (!box) return;
  var host = m.role === 'creator';
  var d = document.createElement('div');
  d.className = 'msg' + (host ? ' host' : '');
  d.innerHTML =
    '<span class="mav" style="background:' + (host ? '#DEF141' : hueFor(m.name)) + '">' +
      esc(m.name.charAt(0).toUpperCase()) + '</span>' +
    '<span class="mtx">' +
      (host ? '<span class="modtag">HOST</span>' : '') +
      '<span class="mu">' + esc(m.name) + '</span>' +
      '<span class="mb">' + esc(m.text) + '</span></span>';
  box.appendChild(d);
  while (box.children.length > 7) box.removeChild(box.firstChild);
}

function wireSay(inputId, btnId) {
  var el = $(inputId);
  if (!el) return;
  function fire() {
    var t = el.value.trim();
    if (!t) return;
    send({ t: 'chat', text: t });
    el.value = '';
  }
  el.addEventListener('keydown', function (e) { if (e.key === 'Enter') fire(); });
  var b = $(btnId);
  if (b) b.addEventListener('click', function () { send({ t: 'chat', text: '👀' }); });
}
wireSay('cSay', 'cEmo');
wireSay('sSay', 'sEmo');

/* ---------------------------------------------------------------- */
/* webrtc                                                            */
/* ---------------------------------------------------------------- */

function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $('cSetupNote').innerHTML = 'This browser will not share a camera here. Open the page over <b>https</b>.';
    return;
  }
  navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: true
  }).then(function (stream) {
    localStream = stream;
    $('camLocal').srcObject = stream;
    $('camLocal').play().catch(function () {});
    Object.keys(peers).forEach(function (id) { addTracks(peers[id]); });
  }).catch(function (err) {
    $('cSetupNote').innerHTML = 'Camera blocked (' + esc(err.name || 'error') + '). Betting still works.';
  });
}
function addTracks(pc) {
  if (!localStream) return;
  var have = pc.getSenders().map(function (s) { return s.track; });
  localStream.getTracks().forEach(function (t) { if (have.indexOf(t) < 0) pc.addTrack(t, localStream); });
}
function onPeerJoin(id) {
  if (myRole !== 'creator') return;
  var pc = new RTCPeerConnection(ICE);
  peers[id] = pc;
  addTracks(pc);
  pc.onicecandidate = function (e) { if (e.candidate) send({ t: 'signal', to: id, data: { candidate: e.candidate } }); };
  pc.createOffer().then(function (o) { return pc.setLocalDescription(o); })
    .then(function () { send({ t: 'signal', to: id, data: { sdp: pc.localDescription } }); })
    .catch(function () {});
}
function onPeerLeft(id) { if (peers[id]) { try { peers[id].close(); } catch (e) {} delete peers[id]; } }
function onSignal(m) {
  var d = m.data || {};
  if (myRole === 'creator') {
    var pc = peers[m.from]; if (!pc) return;
    if (d.sdp) pc.setRemoteDescription(new RTCSessionDescription(d.sdp)).catch(function () {});
    else if (d.candidate) pc.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(function () {});
    return;
  }
  if (!viewerPC) {
    viewerPC = new RTCPeerConnection(ICE);
    viewerPC.ontrack = function (e) {
      var v = $('camRemote');
      if (v.srcObject !== e.streams[0]) {
        v.srcObject = e.streams[0]; v.play().catch(function () {});
        $('sNoFeed').style.display = 'none';
      }
    };
    viewerPC.onicecandidate = function (e) { if (e.candidate) send({ t: 'signal', to: 'creator', data: { candidate: e.candidate } }); };
    viewerPC.onconnectionstatechange = function () {
      if (viewerPC.connectionState === 'failed') {
        $('sNoFeed').style.display = 'grid';
        $('sNoFeed').textContent = 'Video could not connect through this network. Betting still works.';
      }
    };
  }
  if (d.sdp) {
    viewerPC.setRemoteDescription(new RTCSessionDescription(d.sdp))
      .then(function () { return viewerPC.createAnswer(); })
      .then(function (a) { return viewerPC.setLocalDescription(a); })
      .then(function () { send({ t: 'signal', to: 'creator', data: { sdp: viewerPC.localDescription } }); })
      .catch(function () {});
  } else if (d.candidate) {
    viewerPC.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(function () {});
  }
}

})();
