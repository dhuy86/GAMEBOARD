'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const engine = require('./lib/game');

const PORT = Number(process.env.PORT || 4321);
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_PLAYERS = 4;
const IDLE_ROOM_MS = 3 * 60 * 60 * 1000;
const LOBBY_DROP_MS = 60 * 1000;
const TURN_TIMEOUT_MS = 20 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

/* ------------------------------------------------------------------ */
/* Tĩnh                                                                */
/* ------------------------------------------------------------------ */

function serveStatic(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';

  const filePath = path.join(PUBLIC_DIR, path.normalize(pathname).replace(/^([/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Không tìm thấy');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    }).end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.url === '/api/info') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ lan: lanAddresses(), port: PORT }));
    return;
  }
  serveStatic(req, res);
});

/* ------------------------------------------------------------------ */
/* Phòng                                                               */
/* ------------------------------------------------------------------ */

const rooms = new Map();

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b));
}

function makeCode() {
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('Không tạo được mã phòng');
}

function createRoom() {
  const room = {
    code: makeCode(),
    status: 'lobby',
    players: [],
    sockets: new Map(), // token -> ws
    game: null,
    createdAt: Date.now(),
    lastActive: Date.now(),
    turnTimer: null,
    dropTimers: new Map(), // token -> timeout, xoá người chơi rời lobby
    autoPlayed: 0,
  };
  rooms.set(room.code, room);
  return room;
}

function findPlayer(room, token) {
  return room.players.find((p) => p.token === token);
}

function freeColor(room) {
  const used = new Set(room.players.map((p) => p.color));
  return engine.COLORS.find((c) => !used.has(c.id)) || engine.COLORS[0];
}

function addPlayer(room, name) {
  const player = {
    id: 'p' + crypto.randomBytes(4).toString('hex'),
    token: crypto.randomBytes(12).toString('hex'),
    name: String(name || '').trim().slice(0, 12) || 'Người chơi',
    color: freeColor(room).id,
    connected: true,
  };
  room.players.push(player);
  return player;
}

function snapshot(room) {
  return {
    code: room.code,
    status: room.status,
    hostId: room.players[0] ? room.players[0].id : null,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      connected: p.connected,
    })),
    game: room.game,
    config: {
      ...engine.CONFIG,
      colors: engine.COLORS,
    },
  };
}

function sendTo(ws, payload) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function broadcast(room, events = []) {
  if (!room.players.length) return;
  const base = snapshot(room);
  for (const player of room.players) {
    const ws = room.sockets.get(player.token);
    sendTo(ws, { t: 'sync', you: player.id, events, room: base });
  }
  room.lastActive = Date.now();
  armTurnTimer(room);
}

function armTurnTimer(room) {
  clearTimeout(room.turnTimer);
  room.turnTimer = null;
  const game = room.game;
  if (!game || game.status !== 'playing') return;

  const player = game.players[game.turn];
  const ws = player && room.sockets.get(player.token);
  if (ws && ws.readyState === ws.OPEN) return;

  room.turnTimer = setTimeout(() => {
    try {
      const events = engine.autoTurn(room.game);
      broadcast(room, events);
    } catch {
      /* bỏ qua */
    }
  }, TURN_TIMEOUT_MS);
}

/* ------------------------------------------------------------------ */
/* WebSocket                                                           */
/* ------------------------------------------------------------------ */

const wss = new WebSocketServer({ server, path: '/ws' });

function attach(room, player, ws) {
  room.sockets.set(player.token, ws);
  player.connected = true;

  const dropTimer = room.dropTimers.get(player.token);
  if (dropTimer) {
    clearTimeout(dropTimer);
    room.dropTimers.delete(player.token);
  }

  ws.meta = { room, player };
  sendTo(ws, { t: 'joined', code: room.code, token: player.token, you: player.id });
  broadcast(room);
}

function detach(ws) {
  const meta = ws.meta;
  if (!meta) return;
  const { room, player } = meta;
  if (room.sockets.get(player.token) !== ws) return;

  room.sockets.delete(player.token);
  player.connected = false;
  broadcast(room);

  if (room.status === 'lobby') {
    const timer = setTimeout(() => {
      if (room.status !== 'lobby' || player.connected) return;
      room.players = room.players.filter((p) => p.token !== player.token);
      room.dropTimers.delete(player.token);
      if (!room.players.length) rooms.delete(room.code);
      else broadcast(room);
    }, LOBBY_DROP_MS);
    room.dropTimers.set(player.token, timer);
  }
}

function requireMeta(ws) {
  if (!ws.meta) throw new engine.GameError('Bạn chưa vào phòng');
  return ws.meta;
}

/** Rời phòng hiện tại (nếu có) và dọn dẹp ghế ngồi. */
function leaveRoom(ws) {
  const meta = ws.meta;
  if (!meta) return;
  const { room, player } = meta;
  ws.meta = null;
  room.sockets.delete(player.token);
  room.players = room.players.filter((p) => p.token !== player.token);

  if (!room.players.length) {
    clearTimeout(room.turnTimer);
    rooms.delete(room.code);
    return;
  }

  if (room.status === 'playing' && room.game) {
    const gp = room.game.players.find((p) => p.id === player.id);
    if (gp) {
      gp.out = true;
      for (const r of gp.rabbits) r.alive = false;
      if (room.game.players.filter((p) => !p.out).length <= 1) {
        const alive = room.game.players.find((p) => !p.out);
        room.game.status = 'over';
        room.game.winner = alive ? alive.id : null;
        room.game.overReason = alive ? 'last' : 'allout';
      }
    }
  }
  broadcast(room);
}

function handle(ws, msg) {
  switch (msg.t) {
    case 'create': {
      if (ws.meta) leaveRoom(ws);
      const room = createRoom();
      const player = addPlayer(room, msg.name);
      attach(room, player, ws);
      return;
    }

    case 'join': {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        return sendTo(ws, { t: 'error', reason: 'no-room', message: 'Không thấy phòng này. Kiểm tra lại mã nhé.' });
      }

      if (msg.token) {
        const known = findPlayer(room, msg.token);
        if (known) return attach(room, known, ws);
      }
      if (room.status !== 'lobby') {
        return sendTo(ws, { t: 'error', reason: 'playing', message: 'Ván đang chạy rồi, không vào được nữa.' });
      }
      if (room.players.length >= MAX_PLAYERS) {
        return sendTo(ws, { t: 'error', reason: 'full', message: 'Phòng đủ 4 người rồi.' });
      }
      if (ws.meta) leaveRoom(ws);
      const player = addPlayer(room, msg.name);
      attach(room, player, ws);
      return;
    }

    case 'start': {
      const { room, player } = requireMeta(ws);
      if (room.players[0].id !== player.id) throw new engine.GameError('Chỉ chủ phòng bắt đầu được');
      if (room.status !== 'lobby') throw new engine.GameError('Ván đã bắt đầu');
      if (room.players.length < 2) throw new engine.GameError('Cần ít nhất 2 người chơi');
      room.game = engine.createGame(room.players);
      room.status = 'playing';
      broadcast(room, [{ type: 'start' }]);
      return;
    }

    case 'draw': {
      const { room, player } = requireMeta(ws);
      const game = room.game;
      if (!game || game.status !== 'playing') throw new engine.GameError('Ván chưa chạy');
      if (engine.currentPlayer(game).id !== player.id) throw new engine.GameError('Chưa tới lượt bạn');
      const events = engine.drawTurn(game);
      broadcast(room, events);
      return;
    }

    case 'pick': {
      const { room, player } = requireMeta(ws);
      const game = room.game;
      if (!game || game.status !== 'playing') throw new engine.GameError('Ván chưa chạy');
      if (engine.currentPlayer(game).id !== player.id) throw new engine.GameError('Chưa tới lượt bạn');
      const events = engine.pickRabbit(game, String(msg.rabbitId || ''));
      broadcast(room, events);
      return;
    }

    case 'again': {
      const { room, player } = requireMeta(ws);
      if (room.players[0].id !== player.id) throw new engine.GameError('Chỉ chủ phòng mở ván mới được');
      const seated = room.players;
      room.game = engine.createGame(seated);
      room.status = 'playing';
      broadcast(room, [{ type: 'start' }]);
      return;
    }

    case 'leave': {
      leaveRoom(ws);
      return;
    }

    case 'ping':
      sendTo(ws, { t: 'pong' });
      return;

    default:
      return;
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    try {
      handle(ws, msg);
    } catch (err) {
      sendTo(ws, { t: 'error', message: err.message || 'Có lỗi xảy ra' });
    }
  });
  ws.on('close', () => detach(ws));
  ws.on('error', () => detach(ws));
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      /* bỏ qua */
    }
  }
  const now = Date.now();
  for (const room of rooms.values()) {
    if (now - room.lastActive > IDLE_ROOM_MS) {
      clearTimeout(room.turnTimer);
      rooms.delete(room.code);
    }
  }
}, 30 * 1000).unref();

server.listen(PORT, '0.0.0.0', () => {
  const addrs = lanAddresses();
  const lines = [
    '',
    '  🐰  BẪY THỎ — server đang chạy',
    '',
    `  Máy này:   http://localhost:${PORT}`,
  ];
  for (const ip of addrs) lines.push(`  Điện thoại: http://${ip}:${PORT}`);
  if (!addrs.length) lines.push('  (Không thấy IP LAN — kiểm tra kết nối wifi)');
  lines.push('', '  Điện thoại phải dùng CÙNG wifi với máy tính.', '');
  console.log(lines.join('\n'));
});
