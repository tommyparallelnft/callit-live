'use strict';
(function () {

var $ = function (id) { return document.getElementById(id); };

var ws = null, myId = null, myRole = null, myRoom = null;
var FACTIONS = [];
var lastState = null, myBet = null, tickTimer = null;

/* webrtc */
var ICE = { iceServers: [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
] };
var peers = {};        /* creator: spectatorId -> RTCPeerConnection */
var viewerPC = null;   /* spectator: single connection back to creator */
var localStream = null;

/* ---------------------------------------------------------------- */
/* boot                                                              */
/* ---------------------------------------------------------------- */

var qs = new URLSearchParams(location.search);
if (qs.get('room')) $('inRoom').value = qs.get('room').toUpperCase();
try { if (localStorage.getItem('callit_name')) $('inName').value = localStorage.getItem('callit_name'); } catch (e) {}

function show(id) {
  ['landing', 'creator', 'spectator'].forEach(function (s) {
    $(s).className = 'screen' + (s === id ? ' on' : '');
  });
}

function fail(msg) { $('landErr').textContent = msg; }

$('goSpec').addEventListener('click', function () { join('spectator'); });
$('goCreator').addEventListener('click', function () { join('creator'); });

function join(role) {
  var room = ($('inRoom').value || 'MAIN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'MAIN';
  var name = ($('inName').value || '').trim().slice(0, 18);
  if (role === 'spectator' && !name) { fail('Pick a name so people can see you on the board.'); return; }
  try { localStorage.setItem('callit_name', name); } catch (e) {}
  fail('');
  connect(room, role, name);
}

function connect(room, role, name) {
  var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
  ws = new WebSocket(proto + location.host);

  ws.onopen = function () { ws.send(JSON.stringify({ t: 'join', room: room, role: role, name: name })); };

  ws.onmessage = function (ev) {
    var m; try { m = JSON.parse(ev.data); } catch (e) { return; }

    if (m.t === 'error')      { fail(m.message || 'Could not join.'); try { ws.close(); } catch (e) {} return; }
    if (m.t === 'joined')     return onJoined(m);
    if (m.t === 'state')      return onState(m);
    if (m.t === 'result')     return onResult(m);
    if (m.t === 'game_over')  return onGameOver(m);
    if (m.t === 'game_start') {
      if (myRole === 'creator') { $('cFinal').innerHTML = ''; }
      else { $('sFinal').innerHTML = ''; $('sResult').innerHTML = ''; }
      return;
    }
    if (m.t === 'peer_join')  return onPeerJoin(m.id);
    if (m.t === 'peer_left')  return onPeerLeft(m.id);
    if (m.t === 'signal')     return onSignal(m);
    if (m.t === 'creator_left') {
      if (myRole === 'spectator') {
        $('sNoFeed').style.display = 'grid';
        $('sNoFeed').textContent = 'The creator dropped. Waiting for them to come back…';
        $('camRemote').srcObject = null;
      }
    }
  };

  ws.onclose = function () {
    if (myRole) {
      var h = myRole === 'creator' ? $('cHint') : $('sHint');
      if (h) h.innerHTML = 'Disconnected. <b>Reload</b> to rejoin.';
    }
  };
}

function onJoined(m) {
  myId = m.id; myRole = m.role; myRoom = m.room; FACTIONS = m.factions;
  if (myRole === 'creator') {
    show('creator');
    $('cRoom').textContent = m.room;
    var url = location.origin + '/?room=' + m.room;
    $('shareUrl').textContent = url;
    buildFactionButtons($('cFactions'), true);
    startCamera();
  } else {
    show('spectator');
    $('sRoom').textContent = m.room;
    $('sName').textContent = ($('inName').value || 'you').trim();
    buildFactionButtons($('sFactions'), false);
  }
  startTicker();
}

/* ---------------------------------------------------------------- */
/* faction buttons                                                   */
/* ---------------------------------------------------------------- */

function buildFactionButtons(host, isCreator) {
  host.innerHTML = '';
  FACTIONS.forEach(function (f, i) {
    var b = document.createElement('button');
    b.className = 'fbtn' + (i === FACTIONS.length - 1 ? ' f5' : '');
    b.dataset.f = f.id;
    b.innerHTML =
      '<span class="bar" style="background:' + f.color + '"></span>' +
      '<span class="row"><span class="dot" style="background:' + f.color + '"></span>' +
      '<span class="nm">' + f.name + '</span><span class="ct"></span></span>';
    b.addEventListener('click', function () {
      if (isCreator) sendMsg({ t: 'reveal', faction: f.id });
      else placeBet(f.id);
    });
    host.appendChild(b);
  });
}

function sendMsg(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

function placeBet(fid) {
  if (!lastState || lastState.phase !== 'open') return;
  myBet = fid;
  sendMsg({ t: 'bet', faction: fid });
  paintFactions();
}

/* ---------------------------------------------------------------- */
/* state rendering                                                   */
/* ---------------------------------------------------------------- */

var PHASE_TEXT = {
  lobby: 'Lobby', open: 'Betting open', locked: 'Locked — flipping',
  revealed: 'Result', gameover: 'Game over'
};

function money(n) {
  n = Number(n) || 0;
  var s = (n < 0 ? '-' : '') + '$' + Math.abs(n).toFixed(2).replace(/\.00$/, '');
  return s;
}
function signed(n) {
  n = Number(n) || 0;
  return (n > 0 ? '+' : '') + money(n);
}

function onState(m) {
  var prevRound = lastState ? lastState.round : 0;
  var prevPhase = lastState ? lastState.phase : '';
  lastState = m;
  if (m.round !== prevRound || m.phase === 'lobby') myBet = null;

  var potEl = myRole === 'creator' ? $('cPot') : $('sPot');
  if (potEl) {
    if (m.pot > 0 && (m.phase === 'open' || m.phase === 'locked' || m.phase === 'revealed')) {
      potEl.textContent = 'POT ' + money(m.pot);
      potEl.className = 'pot' + (m.game.rollover > 0 && m.phase !== 'revealed' ? ' roll' : '');
    } else if (m.game.rollover > 0) {
      potEl.textContent = money(m.game.rollover) + ' RIDING';
      potEl.className = 'pot roll';
    } else {
      potEl.textContent = '';
      potEl.className = 'pot';
    }
  }

  var word = (m.phase === 'lobby' && m.game.active) ? 'Ready' : (PHASE_TEXT[m.phase] || 'Waiting');
  var label = m.game.active
    ? ('Card ' + Math.min(m.game.roundsDone + (m.phase === 'revealed' ? 0 : 1), m.game.totalRounds) +
       ' of ' + m.game.totalRounds + ' · ' + word)
    : word;

  if (myRole === 'creator') {
    $('cViewers').textContent = m.viewers;
    $('cPhase').textContent = label;

    var inLobby = m.phase === 'lobby' && !m.game.active;
    var over = m.phase === 'gameover';
    $('cLobby').style.display = inLobby ? 'flex' : 'none';
    $('cPlay').style.display  = (!inLobby && !over) ? 'flex' : 'none';
    $('cFinal').style.display = over ? 'flex' : 'none';

    if (inLobby) {
      $('cPlayers').innerHTML = m.board.length
        ? m.board.map(function (r) { return '<span>' + escapeHtml(r.name) + '</span>'; }).join('')
        : '<span class="none">nobody has joined yet</span>';
      $('cStart').disabled = m.board.length === 0;
      $('cStart').textContent = m.board.length ? 'Start game' : 'Waiting for players…';
    } else if (!over) {
      $('cOpen').disabled = !(m.phase === 'lobby' || m.phase === 'revealed');
      $('cOpen').textContent = m.game.roundsDone === 0 ? 'Open betting' : 'Next card';
      $('cLock').disabled = m.phase !== 'open';
      $('cHint').innerHTML = m.phase === 'open'
        ? '<b>' + m.betCount + '</b> of ' + m.viewers + ' have bet · pot ' + money(m.pot) + '. Flip when ready.'
        : m.phase === 'locked'
        ? 'Bets locked, pot ' + money(m.pot) + '. Flip the card and tap what came out.'
        : m.phase === 'revealed'
        ? (m.game.roundsDone >= m.game.totalRounds ? 'Last card done.' : 'Pushed. Open the next card.')
        : 'Open betting, then flip your card and tap what came out.';
    }
  } else {
    $('sViewers').textContent = m.viewers;
    $('sPhase').textContent = label;
    var me = null, rank = '-';
    m.board.forEach(function (r, i) { if (r.id === myId) { me = r; rank = '#' + (i + 1); } });
    if (me) {
      var netEl = $('sNet');
      netEl.textContent = signed(me.net);
      netEl.className = me.net > 0 ? 'up' : (me.net < 0 ? 'down' : '');
      $('sWins').textContent = me.wins;
      $('sRank').textContent = rank;
      if (me.bet) myBet = me.bet;
    }
    $('sHint').innerHTML = m.phase === 'open'
      ? (myBet ? 'Locked in for $1. Wait for the flip.' : 'Tap a faction. Costs $1, winners split the pot.')
      : m.phase === 'locked' ? 'Bets are in. Watch the flip.'
      : m.phase === 'revealed' ? (m.game.roundsDone >= m.game.totalRounds ? 'Tallying up…' : 'Next card coming up.')
      : m.phase === 'gameover' ? 'Game over.'
      : !m.creatorOnline ? 'Waiting for the creator to come online.'
      : 'Waiting for the creator to start the game.';
    paintBoard(m.board);
    if (m.phase !== 'revealed') $('sResult').innerHTML = '';
    if (m.phase !== 'gameover') $('sFinal').innerHTML = '';
    /* at game over the standings card says everything - hide the live widgets under it */
    var over = m.phase === 'gameover';
    $('sFactions').style.display = over ? 'none' : 'grid';
    $('sScore').style.display    = over ? 'none' : 'flex';
    $('sBoard').style.display    = over ? 'none' : 'flex';
    if (over) $('sResult').innerHTML = '';
  }
  paintFactions();
  paintClock();
}

function paintFactions() {
  if (!lastState) return;
  var host = myRole === 'creator' ? $('cFactions') : $('sFactions');
  var open = lastState.phase === 'open';
  Array.prototype.forEach.call(host.children, function (b) {
    var fid = b.dataset.f;
    var count = (lastState.tally && lastState.tally[fid]) || 0;
    var total = lastState.betCount || 0;
    var pct = total ? Math.round((count / total) * 100) : 0;
    b.querySelector('.bar').style.width = pct + '%';
    b.querySelector('.ct').textContent = total ? (pct + '% · ' + count) : '';
    var cls = 'fbtn' + (b.classList.contains('f5') ? ' f5' : '');
    if (myRole === 'spectator') {
      if (myBet === fid) cls += ' mine';
      if (lastState.phase === 'revealed') cls += (lastState.result === fid ? ' won' : ' dim');
      b.disabled = !open;
    } else {
      if (lastState.phase === 'revealed') cls += (lastState.result === fid ? ' won' : ' dim');
      b.disabled = !(lastState.phase === 'open' || lastState.phase === 'locked');
    }
    b.className = cls;
  });
}

function paintBoard(board) {
  var el = $('sBoard');
  el.innerHTML = board.map(function (r, i) {
    var cls = r.net > 0 ? 'up' : (r.net < 0 ? 'down' : '');
    return '<div class="' + (r.id === myId ? 'me' : '') + '">' +
      '<span class="rk">' + (i + 1) + '</span>' +
      '<span class="nm">' + escapeHtml(r.name) + '</span>' +
      '<span class="sk">' + (r.streak > 1 ? ('×' + r.streak) : '') + '</span>' +
      '<span class="net ' + cls + '">' + signed(r.net) + '</span></div>';
  }).join('');
}

function paintClock() {
  var el = myRole === 'creator' ? $('cClock') : $('sClock');
  if (!el || !lastState) return;
  if (lastState.phase !== 'open') { el.textContent = ''; return; }
  var left = Math.max(0, (lastState.endsAt - Date.now()) / 1000);
  el.textContent = left.toFixed(1) + 's';
  el.className = 'clock' + (left <= 3 ? ' hot' : '');
}

function startTicker() {
  clearInterval(tickTimer);
  tickTimer = setInterval(paintClock, 100);
}

function onResult(m) {
  if (myRole !== 'spectator') return;
  var mine = null;
  m.outcomes.forEach(function (o) { if (o.id === myId) mine = o; });
  var f = null;
  FACTIONS.forEach(function (x) { if (x.id === m.result) f = x; });
  var box = $('sResult');
  var split = m.winners ? (m.winners === 1 ? 'took the whole pot' : ('split ' + money(m.pot) + ' ' + m.winners + ' ways')) : '';
  if (!mine || !mine.bet) {
    box.innerHTML = '<div class="result neutral"><b>' + f.name + '</b><span>' +
      (m.winners ? split : 'nobody called it &mdash; ' + money(m.rollover) + ' rides') + '</span></div>';
  } else if (mine.won) {
    box.innerHTML = '<div class="result win"><b>' + f.name + '</b><span>you called it &nbsp;' +
      signed(mine.delta) + ' &nbsp;(' + split + ')</span></div>';
  } else {
    box.innerHTML = '<div class="result lose"><b>' + f.name + '</b><span>' +
      (m.winners ? ('-$1 &nbsp;&middot;&nbsp; ' + split) : 'nobody called it &mdash; ' + money(m.rollover) + ' rides') +
      '</span></div>';
  }
  if (navigator.vibrate) { try { navigator.vibrate(mine && mine.won ? [40, 60, 40] : 30); } catch (e) {} }
}

function finalHtml(m, forCreator) {
  var champ = m.final[0];
  var rows = m.final.map(function (r, i) {
    var cls = (i === 0 ? 'win1' : '') + (r.id === myId ? ' me' : '');
    return '<div class="' + cls + '">' +
      '<span class="rk">' + (i + 1) + '</span>' +
      '<span class="nm">' + escapeHtml(r.name) + '</span>' +
      '<span class="w">' + r.wins + '/' + m.rounds + '</span>' +
      '<span class="net ' + (r.net > 0 ? 'up' : (r.net < 0 ? 'down' : '')) + '">' + signed(r.net) + '</span></div>';
  }).join('');

  var head = champ && champ.net > 0
    ? '<div class="champ"><b>' + escapeHtml(champ.name) + '</b><span>up ' + money(champ.net) +
      ' over ' + m.rounds + ' cards</span></div>'
    : '<div class="champ"><b>No winner</b><span>nobody finished ahead</span></div>';

  var tail = m.unclaimed > 0
    ? '<div class="tiny">' + money(m.unclaimed) + ' was never claimed.</div>' : '';

  return '<div class="final"><div class="ft">Final standings</div>' + head +
         '<div class="rows">' + rows + '</div>' + tail +
         (forCreator ? '<button class="btn primary" id="cAgain">New game</button>' : '') +
         '</div>';
}

function onGameOver(m) {
  if (myRole === 'creator') {
    $('cFinal').innerHTML = finalHtml(m, true);
    $('cFinal').style.display = 'flex';
    $('cPlay').style.display = 'none';
    var again = $('cAgain');
    if (again) again.addEventListener('click', function () {
      sendMsg({ t: 'start_game', rounds: Number($('inRounds').value) || 5 });
    });
  } else {
    $('sFinal').innerHTML = finalHtml(m, false);
    $('sResult').innerHTML = '';
    if (navigator.vibrate) { try { navigator.vibrate([60, 80, 60]); } catch (e) {} }
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

/* ---------------------------------------------------------------- */
/* creator controls                                                  */
/* ---------------------------------------------------------------- */

$('cStart').addEventListener('click', function () {
  sendMsg({ t: 'start_game', rounds: Number($('inRounds').value) || 5 });
});
$('cOpen').addEventListener('click', function () { sendMsg({ t: 'open', lockSeconds: 12 }); });
$('cLock').addEventListener('click', function () { sendMsg({ t: 'lock' }); });
$('cEnd').addEventListener('click', function () { sendMsg({ t: 'end_game' }); });
$('copyUrl').addEventListener('click', function () {
  var t = $('shareUrl').textContent;
  var btn = this;
  if (navigator.clipboard) navigator.clipboard.writeText(t).catch(function () {});
  btn.textContent = 'COPIED';
  setTimeout(function () { btn.textContent = 'COPY'; }, 1400);
});

/* ---------------------------------------------------------------- */
/* webrtc - creator publishes, each spectator subscribes             */
/* ---------------------------------------------------------------- */

function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $('cHint').innerHTML = 'This browser will not share a camera here. Open the page over <b>https</b>.';
    return;
  }
  navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: true
  }).then(function (stream) {
    localStream = stream;
    var v = $('camLocal');
    v.srcObject = stream;
    v.play().catch(function () {});
    Object.keys(peers).forEach(function (id) { addTracks(peers[id]); });
  }).catch(function (err) {
    $('cHint').innerHTML = 'Camera blocked (' + escapeHtml(err.name || 'error') +
      '). Spectators will still see the betting UI.';
  });
}

function addTracks(pc) {
  if (!localStream) return;
  var have = pc.getSenders().map(function (s) { return s.track; });
  localStream.getTracks().forEach(function (t) {
    if (have.indexOf(t) < 0) pc.addTrack(t, localStream);
  });
}

function onPeerJoin(id) {
  if (myRole !== 'creator') return;
  var pc = new RTCPeerConnection(ICE);
  peers[id] = pc;
  addTracks(pc);
  pc.onicecandidate = function (e) {
    if (e.candidate) sendMsg({ t: 'signal', to: id, data: { candidate: e.candidate } });
  };
  pc.createOffer().then(function (offer) {
    return pc.setLocalDescription(offer);
  }).then(function () {
    sendMsg({ t: 'signal', to: id, data: { sdp: pc.localDescription } });
  }).catch(function () {});
}

function onPeerLeft(id) {
  if (peers[id]) { try { peers[id].close(); } catch (e) {} delete peers[id]; }
}

function onSignal(m) {
  var data = m.data || {};
  if (myRole === 'creator') {
    var pc = peers[m.from];
    if (!pc) return;
    if (data.sdp) pc.setRemoteDescription(new RTCSessionDescription(data.sdp)).catch(function () {});
    else if (data.candidate) pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(function () {});
    return;
  }
  /* spectator */
  if (!viewerPC) {
    viewerPC = new RTCPeerConnection(ICE);
    viewerPC.ontrack = function (e) {
      var v = $('camRemote');
      if (v.srcObject !== e.streams[0]) {
        v.srcObject = e.streams[0];
        v.play().catch(function () {});
        $('sNoFeed').style.display = 'none';
      }
    };
    viewerPC.onicecandidate = function (e) {
      if (e.candidate) sendMsg({ t: 'signal', to: 'creator', data: { candidate: e.candidate } });
    };
    viewerPC.onconnectionstatechange = function () {
      if (viewerPC.connectionState === 'failed') {
        $('sNoFeed').style.display = 'grid';
        $('sNoFeed').textContent = 'Video could not connect through this network. Betting still works.';
      }
    };
  }
  if (data.sdp) {
    viewerPC.setRemoteDescription(new RTCSessionDescription(data.sdp))
      .then(function () { return viewerPC.createAnswer(); })
      .then(function (a) { return viewerPC.setLocalDescription(a); })
      .then(function () { sendMsg({ t: 'signal', to: 'creator', data: { sdp: viewerPC.localDescription } }); })
      .catch(function () {});
  } else if (data.candidate) {
    viewerPC.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(function () {});
  }
}

})();
