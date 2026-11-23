'use strict';

/* ================================================================== */
/* Trạng thái                                                          */
/* ================================================================== */

const S = {
  ws: null,
  config: null,
  room: null,
  game: null,
  you: null,
  code: null,
  token: null,
  queue: Promise.resolve(),
  busy: false,
  resultShown: false,
  lastCard: null,
  lastLogText: '',
  reconnectTimer: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const screens = {
  entry: $('#screen-entry'),
  lobby: $('#screen-lobby'),
  game: $('#screen-game'),
};

let cells = {}; // pos -> element
let tokensLayer = null;
let boardWrap = null;
let burrowEl = null;

/* ================================================================== */
/* Tiện ích                                                            */
/* ================================================================== */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function show(screen) {
  for (const [key, node] of Object.entries(screens)) node.classList.toggle('active', key === screen);
}

let toastTimer = null;
function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.hidden = true;
  }, 3200);
}

let ac = null;
function sfx(kind) {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
    const now = ac.currentTime;
    const notes = {
      card: [{ f: 520, t: 0, d: 0.08 }, { f: 760, t: 0.07, d: 0.1 }],
      hop: [{ f: 400, t: 0, d: 0.08 }, { f: 620, t: 0.06, d: 0.09 }],
      fall: [{ f: 320, t: 0, d: 0.16 }, { f: 180, t: 0.12, d: 0.26 }, { f: 90, t: 0.26, d: 0.3 }],
      spin: [{ f: 300, t: 0, d: 0.1 }, { f: 420, t: 0.08, d: 0.1 }, { f: 560, t: 0.16, d: 0.12 }],
      win: [{ f: 523, t: 0, d: 0.12 }, { f: 659, t: 0.12, d: 0.12 }, { f: 784, t: 0.24, d: 0.2 }],
      error: [{ f: 220, t: 0, d: 0.18 }],
    };
    for (const n of notes[kind] || []) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = kind === 'fall' ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(n.f, now + n.t);
      gain.gain.setValueAtTime(0.0001, now + n.t);
      gain.gain.exponentialRampToValueAtTime(0.09, now + n.t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
      osc.connect(gain).connect(ac.destination);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.05);
    }
  } catch {
    /* bỏ qua */
  }
}

/* ================================================================== */
/* Kết nối                                                             */
/* ================================================================== */

function connect() {
  if (S.ws && (S.ws.readyState === WebSocket.OPEN || S.ws.readyState === WebSocket.CONNECTING)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    const ws = new WebSocket(proto + location.host + '/ws');
    ws.addEventListener('open', () => {
      S.ws = ws;
      if (S.code && S.token) send({ t: 'join', code: S.code, token: S.token, name: nameValue() });
      resolve();
    });
    ws.addEventListener('message', (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      onMessage(msg);
    });
    ws.addEventListener('close', () => {
      S.ws = null;
      if (S.code) {
        toast('Mất kết nối — đang thử lại…');
        clearTimeout(S.reconnectTimer);
        S.reconnectTimer = setTimeout(connect, 2000);
      }
    });
    ws.addEventListener('error', () => {
      if (!S.ws) reject(new Error('Không kết nối được server'));
    });
  });
}

function send(payload) {
  if (S.ws && S.ws.readyState === WebSocket.OPEN) S.ws.send(JSON.stringify(payload));
}

function onMessage(msg) {
  switch (msg.t) {
    case 'joined':
      S.code = msg.code;
      S.token = msg.token;
      localStorage.setItem('bt:token:' + msg.code, msg.token);
      history.replaceState(null, '', '?room=' + msg.code);
      setLoading(false);
      return;

    case 'sync': {
      const prev = S.game;
      S.room = msg.room;
      S.you = msg.you;
      S.config = msg.room.config;
      S.game = msg.room.game;
      S.queue = S.queue
        .then(() => applyUpdate(msg.events || [], prev))
        .catch((err) => console.warn(err));
      return;
    }

    case 'error':
      if (msg.reason === 'no-room' || msg.reason === 'playing') {
        if (S.code) localStorage.removeItem('bt:token:' + S.code);
        S.token = null;
        $('#codeInput').value = S.code || '';
        show('entry');
      }
      toast(msg.message || 'Có lỗi');
      setLoading(false);
      sfx('error');
      return;

    default:
      return;
  }
}

/* ================================================================== */
/* Vòng render                                                         */
/* ================================================================== */

async function applyUpdate(events, prevGame) {
  S.busy = true;
  try {
    if (S.room.status === 'lobby') {
      renderLobby();
      return;
    }
    ensureGameUI();
    show('game');
    fitBoard();
    await animateEvents(events);
    syncTokens();
    renderHud();
    maybeShowResult();
  } finally {
    S.busy = false;
  }
}

function ensureGameUI() {
  if (cells[1]) return;
  buildBoard();
}

/* --------------------------- Sân chờ ------------------------------ */

let lanHost = null;

async function ensureLanHost() {
  if (lanHost !== null) return lanHost;
  const h = location.hostname;
  if (h !== 'localhost' && h !== '127.0.0.1' && h !== '::1' && h !== '[::1]') {
    lanHost = '';
    return lanHost;
  }
  try {
    const res = await fetch('/api/info', { cache: 'no-store' });
    const info = await res.json();
    lanHost = info.lan && info.lan.length ? `${info.lan[0]}:${info.port}` : '';
  } catch {
    lanHost = '';
  }
  return lanHost;
}

function joinUrl() {
  const base = lanHost ? `http://${lanHost}` : location.origin;
  return base + '/?room=' + S.code;
}

function updateJoinBox() {
  const url = joinUrl();
  $('#joinUrl').textContent = url.replace(/^https?:\/\//, '');
  $('#qrImg').src =
    'https://api.qrserver.com/v1/create-qr-code/?size=320x320&margin=6&data=' + encodeURIComponent(url);
}

function renderLobby() {
  const room = S.room;
  show('lobby');
  $('#lobbyCode').textContent = room.code;
  updateJoinBox();
  ensureLanHost().then(updateJoinBox);
  $('#qrFail').hidden = true;
  $('#qrImg').hidden = false;

  const host = room.hostId === S.you;
  const players = room.players;
  $('#playerCount').textContent = players.length + '/4';

  const rows = players
    .map((p) => {
      const color = colorOf(p.color);
      return `<div class="player-row ${p.id === S.you ? 'you' : ''}">
        <span class="dot" style="background:${color.hex}"></span>
        <span class="player-name">${esc(p.name)}${p.id === S.you ? ' (bạn)' : ''}</span>
        ${p.id === room.hostId ? '<span class="tag">Chủ phòng</span>' : ''}
        ${p.connected ? '' : '<span class="tag off">Mất kết nối</span>'}
      </div>`;
    })
    .concat(
      Array.from({ length: Math.max(0, 4 - players.length) }, () => {
        return `<div class="player-row empty"><span class="dot" style="background:#e2e8e4"></span>
          <span class="player-name">Đang chờ người chơi…</span></div>`;
      })
    )
    .join('');

  $('#lobbyPlayers').innerHTML = rows;

  const startBtn = $('#startBtn');
  startBtn.hidden = !host;
  startBtn.disabled = players.length < 2;
  startBtn.textContent = players.length < 2 ? 'Bắt đầu (cần thêm người)' : 'Bắt đầu ván';

  $('#lobbyHint').textContent = host
    ? players.length < 2
      ? 'Mời thêm ít nhất 1 người bằng mã QR.'
      : 'Khi mọi người đã vào đủ, bấm Bắt đầu.'
    : 'Chờ chủ phòng bắt đầu…';
}

/* --------------------------- Bàn cờ ------------------------------- */

function colorOf(id) {
  const list = (S.config && S.config.colors) || [];
  if (typeof id === 'number') return list[id] || list[0] || { hex: '#22c55e', dark: '#15803d', name: 'green' };
  return list.find((c) => c.id === id) || list[0] || { hex: '#22c55e', dark: '#15803d', name: 'green' };
}

function trapIsOpen(rot, pos) {
  const cfg = S.config;
  const idx = cfg.traps.indexOf(pos);
  if (idx < 0) return false;
  return (idx + rot) % cfg.rotStates < cfg.openPerState;
}

function buildBoard() {
  const cfg = S.config;
  const grid = $('#grid');
  grid.innerHTML = '';
  cells = {};
  boardWrap = $('#boardWrap');
  burrowEl = $('#burrow');

  if (!tokensLayer || !tokensLayer.isConnected) {
    tokensLayer = $('#tokens');
  }
  tokensLayer.innerHTML = '';

  const COLS = 4;
  const rows = Math.ceil(cfg.track / COLS);

  for (let pos = 1; pos <= cfg.track; pos++) {
    const i = pos - 1;
    const rowFromBottom = Math.floor(i / COLS);
    let col = i % COLS;
    if (rowFromBottom % 2 === 1) col = COLS - 1 - col;

    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.dataset.pos = String(pos);
    cell.style.gridColumn = String(col + 1);
    cell.style.gridRow = String(rows - rowFromBottom);

    if (cfg.traps.includes(pos)) {
      cell.classList.add('trap');
      const hatch = document.createElement('div');
      hatch.className = 'hatch';
      cell.appendChild(hatch);
    }

    if (pos === cfg.track) cell.classList.add('goal');

    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(pos);
    cell.appendChild(num);

    grid.appendChild(cell);
    cells[pos] = cell;
  }

  applyRotation(S.game ? S.game.rot : 0);
  fitBoard();
}

/** Canh củ cà rốt thẳng trên ô đỉnh đồi. */
function positionCarrot() {
  const top = cells[S.config.track];
  const carrot = $('#carrot');
  const zone = $('.summit-zone');
  if (!top || !carrot || !zone) return;
  const cellRect = top.getBoundingClientRect();
  const zoneRect = zone.getBoundingClientRect();
  carrot.style.left = cellRect.left - zoneRect.left + cellRect.width / 2 + 'px';
}

/** Chọn cỡ ô sao cho cả đồi + chuồng vừa khít màn hình điện thoại. */
function fitBoard() {
  const wrap = $('#boardWrap');
  if (!wrap || !S.config) return;

  const style = getComputedStyle(wrap);
  const availW = wrap.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const availH = wrap.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  if (availW <= 0 || availH <= 0) return;

  const rows = Math.ceil(S.config.track / 4);
  const gap = Math.max(3, Math.min(8, Math.round(availW * 0.018)));
  const byWidth = (availW - (4 - 1) * gap) / 4;
  // chiều cao: đỉnh đồi (.92 ô) + rows ô + (rows-1) khe + chuồng (.95 ô)
  const byHeight = (availH - (rows - 1) * gap) / (rows + 2);
  const cell = Math.max(32, Math.min(byWidth, byHeight, 88));

  document.documentElement.style.setProperty('--cell', cell.toFixed(2) + 'px');
  document.documentElement.style.setProperty('--gap', gap + 'px');
  positionCarrot();
}

function applyRotation(rot) {
  const cfg = S.config;
  for (const pos of cfg.traps) {
    const cell = cells[pos];
    if (cell) cell.classList.toggle('open', trapIsOpen(rot, pos));
  }
  const badge = $('#carrotNum');
  if (badge) badge.textContent = String(rot);
}

/* --------------------------- Token thỏ ---------------------------- */

function rabbitSVG(hex, dark) {
  return `<svg viewBox="0 0 44 48" aria-hidden="true">
    <ellipse cx="15" cy="13" rx="5.2" ry="12.5" fill="${hex}" transform="rotate(-14 15 13)"/>
    <ellipse cx="29" cy="13" rx="5.2" ry="12.5" fill="${hex}" transform="rotate(14 29 13)"/>
    <ellipse cx="15" cy="14" rx="2.1" ry="7.5" fill="#fff" opacity=".55" transform="rotate(-14 15 14)"/>
    <ellipse cx="29" cy="14" rx="2.1" ry="7.5" fill="#fff" opacity=".55" transform="rotate(14 29 14)"/>
    <ellipse cx="22" cy="33" rx="12.5" ry="13.5" fill="${hex}"/>
    <ellipse cx="22" cy="37" rx="8.5" ry="8" fill="#fff" opacity=".35"/>
    <circle cx="17" cy="30" r="2.3" fill="#12251a"/>
    <circle cx="27" cy="30" r="2.3" fill="#12251a"/>
    <circle cx="17.8" cy="29.2" r=".8" fill="#fff"/>
    <circle cx="27.8" cy="29.2" r=".8" fill="#fff"/>
    <path d="M19.5 35.5q2.5 2.6 5 0" fill="none" stroke="#12251a" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="12" cy="34" r="2.6" fill="${dark}" opacity=".25"/>
    <circle cx="32" cy="34" r="2.6" fill="${dark}" opacity=".25"/>
  </svg>`;
}

function tokenKey(playerId, rabbitId) {
  return playerId + ':' + rabbitId;
}

function tokenEl(playerId, rabbitId) {
  return tokensLayer ? tokensLayer.querySelector(`[data-pk="${tokenKey(playerId, rabbitId)}"]`) : null;
}

function ensureToken(player, rabbit) {
  let node = tokenEl(player.id, rabbit.id);
  if (node) return node;
  node = document.createElement('div');
  node.className = 'token';
  node.dataset.pk = tokenKey(player.id, rabbit.id);
  node.dataset.player = player.id;
  node.dataset.rabbit = rabbit.id;
  const color = colorOf(player.color);
  node.innerHTML = rabbitSVG(color.hex, color.dark || '#000');
  if (player.id === S.you) node.classList.add('mine');
  tokensLayer.appendChild(node);
  return node;
}

function anchorFor(pos) {
  const base = boardWrap.getBoundingClientRect();
  let target;
  if (pos <= 0) {
    target = burrowEl.getBoundingClientRect();
  } else {
    const cell = cells[pos];
    if (!cell) return { x: 0, y: 0 };
    target = cell.getBoundingClientRect();
  }
  return {
    x: target.left - base.left + target.width / 2,
    y: target.top - base.top + target.height / 2,
  };
}

function syncTokens() {
  const game = S.game;
  if (!game || !tokensLayer) return;

  const alive = new Set();
  const groups = new Map();

  for (const player of game.players) {
    for (const rabbit of player.rabbits) {
      if (!rabbit.alive) continue;
      const key = tokenKey(player.id, rabbit.id);
      alive.add(key);
      if (!groups.has(rabbit.pos)) groups.set(rabbit.pos, []);
      groups.get(rabbit.pos).push({ player, rabbit });
    }
  }

  // Bỏ token của thỏ đã rơi.
  for (const node of $$('.token', tokensLayer)) {
    if (!alive.has(node.dataset.pk)) node.remove();
  }

  const card = game.pending && game.pending.card;
  const valid = new Set(card && card.k === 'm' ? game.pending.validRabbitIds : []);
  const pendingOwner = game.pending ? game.pending.playerId : null;

  for (const [pos, list] of groups) {
    list.sort((a, b) => a.rabbit.no - b.rabbit.no);
    list.forEach(({ player, rabbit }, idx) => {
      const node = ensureToken(player, rabbit);
      const n = list.length;
      const inBurrow = pos <= 0;

      let x;
      let y;
      if (inBurrow) {
        const br = burrowEl.getBoundingClientRect();
        const bw = boardWrap.getBoundingClientRect();
        const step = n > 1 ? Math.min((br.width * 0.92) / (n - 1), 36) : 0;
        x = br.left - bw.left + br.width / 2 + (idx - (n - 1) / 2) * step;
        y = br.top - bw.top + br.height * 0.52;
      } else {
        const base = anchorFor(pos);
        const step = n > 1 ? (cells[pos] ? cells[pos].offsetWidth * 0.36 : 18) : 0;
        x = base.x + (idx - (n - 1) / 2) * step;
        y = base.y - (idx % 2) * 3;
      }

      const scale = inBurrow ? (n > 8 ? 0.7 : 0.86) : 1;
      const transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${scale})`;
      node.dataset.base = transform;
      node.style.transform = transform;
      node.style.opacity = '';

      const selectable = player.id === S.you && pendingOwner === S.you && valid.has(rabbit.id);
      node.classList.toggle('selectable', selectable);
      if (pos > 0) cells[pos].classList.toggle('selectable', selectable);
    });
  }

  if (!game.pending) {
    for (const pos of Object.keys(cells)) cells[pos].classList.remove('selectable');
  }
}

/* --------------------------- HUD ---------------------------------- */

function cardFace(card) {
  if (!card) return '<span class="card-empty">?</span>';
  if (card.k === 'r') return '<div class="card-face"><span class="emoji">🥕</span><small>xoay</small></div>';
  return `<div class="card-face"><b>${card.n}</b><small>bước</small></div>`;
}

function showCard(card) {
  const slot = $('#cardSlot');
  const key = card ? (card.k === 'r' ? 'rot' : 'm' + card.n) : '';
  if (slot.dataset.card === key) return; // giữ nguyên, khỏi lật lại mỗi lần đồng bộ
  slot.dataset.card = key;
  slot.classList.toggle('rot', !!card && card.k === 'r');
  slot.classList.toggle('filled', !!card);
  slot.classList.remove('deal');
  slot.innerHTML = `<div class="card-slot-inner">${cardFace(card)}</div>`;
  if (card) {
    void slot.offsetWidth;
    slot.classList.add('deal');
  }
}

function renderHud() {
  const game = S.game;
  if (!game) return;

  const me = game.players.find((p) => p.id === S.you);
  const turnPlayer = game.players[game.turn];
  const myTurn = game.status === 'playing' && turnPlayer && turnPlayer.id === S.you;

  const badge = $('#turnBadge');
  badge.classList.toggle('mine', myTurn);
  if (game.status === 'over') {
    badge.textContent = 'Ván đã kết thúc';
  } else if (myTurn) {
    badge.textContent = 'Lượt của bạn';
  } else {
    badge.textContent = `Lượt: ${turnPlayer ? turnPlayer.name : '—'}`;
  }
  badge.style.background = !myTurn && game.status === 'playing' && turnPlayer
    ? hexA(colorOf(turnPlayer.color).hex, 0.16)
    : '';

  $('#carrotNum').textContent = String(game.rot);
  applyRotation(game.rot);

  const pending = game.pending;
  showCard(pending ? pending.card : S.lastCard);

  const prompt = $('#prompt');
  const drawBtn = $('#drawBtn');

  if (game.status === 'over') {
    prompt.innerHTML = game.winner
      ? `<strong>${esc(nameOf(game, game.winner))}</strong> đã thắng ván này.`
      : 'Không ai thắng — tất cả đều rơi hố.';
    drawBtn.hidden = true;
  } else if (myTurn && pending) {
    prompt.innerHTML = `Thẻ <strong>đi ${pending.card.n} bước</strong> — chọn một chú thỏ.`;
    drawBtn.hidden = true;
  } else if (myTurn) {
    prompt.innerHTML = '<strong>Tới lượt bạn.</strong> Rút một lá bài.';
    drawBtn.hidden = false;
    drawBtn.disabled = false;
  } else {
    prompt.innerHTML = `Đang chờ <strong>${esc(turnPlayer ? turnPlayer.name : '…')}</strong>…`;
    drawBtn.hidden = true;
  }

  renderTray(me, pending, myTurn);
  renderLog(game);
}

function nameOf(game, id) {
  const p = game.players.find((x) => x.id === id);
  return p ? p.name : '—';
}

function renderTray(me, pending, myTurn) {
  const tray = $('#tray');
  if (!me) {
    tray.innerHTML = '';
    return;
  }
  const color = colorOf(me.color);
  const valid = new Set(pending && pending.card.k === 'm' ? pending.validRabbitIds : []);

  tray.innerHTML = me.rabbits
    .map((r) => {
      const usable = myTurn && !!pending && valid.has(r.id);
      const cls = ['tray-item', usable ? 'usable' : '', r.alive ? '' : 'dead'].join(' ').trim();
      const label = r.alive ? (r.pos === 0 ? 'chuồng' : 'ô ' + r.pos) : 'rơi';
      return `<button class="${cls}" data-rabbit="${r.id}" ${usable ? '' : 'disabled'}>
        <span class="tray-rabbit">${rabbitSVG(color.hex, color.dark)}</span>
        <span>Thỏ ${r.no}</span>
        <span class="muted" style="font-weight:600">${label}</span>
      </button>`;
    })
    .join('');
}

function renderLog(game) {
  const node = $('#log');
  const lines = game.log.slice(-4);
  const newest = lines.length ? lines[lines.length - 1].text : '';
  if (newest === S.lastLogText && node.childElementCount) return;
  S.lastLogText = newest;
  node.innerHTML = lines.map((l) => `<div class="log-line">${esc(l.text)}</div>`).join('');
}

function hexA(hex, alpha) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/* --------------------------- Diễn hoạt ---------------------------- */

async function animateEvents(events) {
  for (const ev of events) {
    if (ev.type === 'start') {
      onRoundStart();
      await wait(120);
      continue;
    }
    if (ev.type === 'card') {
      S.lastCard = ev.card;
      showCard(ev.card);
      sfx('card');
      await wait(320);
      continue;
    }
    if (ev.type === 'move') {
      const node = tokenEl(ev.playerId, ev.rabbitId);
      if (node) {
        const base = anchorFor(ev.to);
        node.dataset.base = `translate(${base.x.toFixed(1)}px, ${base.y.toFixed(1)}px)`;
        node.style.transform = node.dataset.base;
      }
      sfx('hop');
      await wait(400);
      continue;
    }
    if (ev.type === 'fall') {
      await animateFall(ev);
      continue;
    }
    if (ev.type === 'rotate') {
      applyRotation(ev.to);
      $('#carrotNum').textContent = String(ev.to);
      const carrot = $('#carrot');
      carrot.classList.remove('spin');
      void carrot.offsetWidth;
      carrot.classList.add('spin');
      sfx('spin');
      await wait(560);
      continue;
    }
    if (ev.type === 'skip') {
      sfx('error');
      await wait(260);
      continue;
    }
    if (ev.type === 'out') {
      toast(`${nameOf(S.game, ev.playerId)} hết thỏ!`);
      await wait(400);
      continue;
    }
    if (ev.type === 'over') {
      sfx('win');
      continue;
    }
  }
}

async function animateFall(ev) {
  const node = tokenEl(ev.playerId, ev.rabbitId);
  sfx('fall');
  if (!node) {
    await wait(260);
    return;
  }
  const base = node.dataset.base || node.style.transform || '';
  node.classList.add('falling');
  node.style.transform = `${base} scale(.12) rotate(160deg) translateY(6px)`;
  node.style.opacity = '0';
  await wait(460);
  node.remove();
}

function onRoundStart() {
  S.resultShown = false;
  S.lastLogText = '';
  S.lastCard = null;
  hideOverlay();
  if (tokensLayer) tokensLayer.innerHTML = '';
  if (S.game) applyRotation(S.game.rot);
}

/* --------------------------- Kết thúc ----------------------------- */

function maybeShowResult() {
  const game = S.game;
  if (!game || game.status !== 'over' || S.resultShown) return;
  S.resultShown = true;
  const winner = game.players.find((p) => p.id === game.winner);
  $('#overlayEmoji').textContent = winner ? '🥕' : '🕳️';
  $('#overlayTitle').textContent = winner ? `${winner.name} thắng!` : 'Không ai thắng';
  $('#overlayText').textContent = !winner
    ? 'Cả bốn nhà đều rơi xuống hố.'
    : game.overReason === 'last'
      ? 'Những nhà khác đã mất hết thỏ — còn thỏ trên đồi là thắng.'
      : 'Chú thỏ đầu tiên chạm được củ cà rốt.';

  $('#overlayScores').innerHTML = game.players
    .map((p) => {
      const alive = p.rabbits.filter((r) => r.alive).length;
      const reached = Math.max(...p.rabbits.map((r) => r.pos));
      const color = colorOf(p.color);
      return `<div class="overlay-score">
        <span class="dot" style="background:${color.hex}"></span>
        <span style="flex:1;text-align:left">${esc(p.name)}</span>
        <span class="muted">${alive} thỏ · ô ${reached}</span>
      </div>`;
    })
    .join('');

  $('#againBtn').hidden = S.room.hostId !== S.you;
  $('#overlay').hidden = false;
}

function hideOverlay() {
  $('#overlay').hidden = true;
}

/* ================================================================== */
/* Hành động                                                           */
/* ================================================================== */

function nameValue() {
  return ($('#nameInput').value || '').trim();
}

function nameKey() {
  return 'bt:name';
}

let loading = false;
function setLoading(on) {
  loading = on;
  $('#createBtn').disabled = on;
  $('#joinBtn').disabled = on;
}

async function doCreate() {
  const name = nameValue();
  if (!name) return needName();
  localStorage.setItem(nameKey(), name);
  setLoading(true);
  try {
    await connect();
    send({ t: 'create', name });
  } catch {
    setLoading(false);
    toast('Không kết nối được server');
  }
}

async function doJoin() {
  const name = nameValue();
  const code = ($('#codeInput').value || '').trim().toUpperCase();
  if (!name) return needName();
  if (code.length !== 4) {
    $('#entryError').textContent = 'Mã phòng gồm 4 ký tự.';
    $('#entryError').hidden = false;
    return;
  }
  localStorage.setItem(nameKey(), name);
  setLoading(true);
  try {
    await connect();
    S.code = code;
    S.token = null;
    send({ t: 'join', code, name });
  } catch {
    setLoading(false);
    toast('Không kết nối được server');
  }
}

function needName() {
  $('#entryError').textContent = 'Nhập tên của bạn trước đã.';
  $('#entryError').hidden = false;
  $('#nameInput').focus();
}

function onDraw() {
  if (S.busy) return;
  S.busy = true;
  const btn = $('#drawBtn');
  btn.disabled = true;
  sfx('hop');
  send({ t: 'draw' });
  setTimeout(() => { S.busy = false; btn.disabled = false; }, 900);
}

function onPick(rabbitId) {
  if (S.busy || !rabbitId) return;
  send({ t: 'pick', rabbitId });
}

/* ================================================================== */
/* Gắn sự kiện                                                         */
/* ================================================================== */

$('#createBtn').addEventListener('click', doCreate);
$('#joinBtn').addEventListener('click', doJoin);
$('#codeInput').addEventListener('input', (e) => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  $('#entryError').hidden = true;
});
$('#codeInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') doJoin();
});
$('#nameInput').addEventListener('input', () => {
  $('#entryError').hidden = true;
});

$('#startBtn').addEventListener('click', () => send({ t: 'start' }));
$('#drawBtn').addEventListener('click', onDraw);

$('#copyBtn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(joinUrl());
    toast('Đã chép link mời');
  } catch {
    toast(joinUrl());
  }
});

$('#qrImg').addEventListener('error', () => {
  $('#qrImg').hidden = true;
  $('#qrFail').hidden = false;
});

tokensLayer = $('#tokens');
tokensLayer.addEventListener('click', (e) => {
  const node = e.target.closest('.token.selectable');
  if (!node) return;
  onPick(node.dataset.rabbit);
});

$('#tray').addEventListener('click', (e) => {
  const btn = e.target.closest('.tray-item.usable');
  if (!btn) return;
  onPick(btn.dataset.rabbit);
});

$('#againBtn').addEventListener('click', () => {
  hideOverlay();
  send({ t: 'again' });
});

$('#closeOverlay').addEventListener('click', hideOverlay);

$('#quitBtn').addEventListener('click', () => {
  if (!confirm('Rời phòng? Bạn sẽ không chơi tiếp ván này được.')) return;
  send({ t: 'leave' });
  if (S.code) localStorage.removeItem('bt:token:' + S.code);
  S.code = null;
  S.token = null;
  S.game = null;
  S.resultShown = false;
  S.lastLogText = '';
  cells = {};
  hideOverlay();
  history.replaceState(null, '', location.pathname);
  show('entry');
});

window.addEventListener('resize', () => {
  if (S.game) {
    fitBoard();
    syncTokens();
  }
});

/* ================================================================== */
/* Khởi động                                                           */
/* ================================================================== */

(function boot() {
  $('#nameInput').value = localStorage.getItem(nameKey()) || '';

  const params = new URLSearchParams(location.search);
  const room = (params.get('room') || '').toUpperCase();
  if (!room) {
    show('entry');
    return;
  }

  $('#codeInput').value = room;
  const token = localStorage.getItem('bt:token:' + room);
  if (token) {
    // Vào lại ván đang chơi (tải lại trang, khoá màn hình…)
    S.code = room;
    S.token = token;
    show('entry');
    setLoading(true);
    connect()
      .then(() => {
        send({ t: 'join', code: room, token, name: localStorage.getItem(nameKey()) || '' });
      })
      .catch(() => setLoading(false));
    return;
  }

  show('entry');
  if (localStorage.getItem(nameKey())) $('#nameInput').focus();
})();
