'use strict';

/** Kiểm tra end-to-end: 2 client WebSocket chơi trọn một ván. Chạy: node scripts/smoke.js */

const WebSocket = require('ws');

const URL = process.env.WS_URL || 'ws://127.0.0.1:4321/ws';
const NAMES = ['An', 'Bình', 'Cường', 'Dung'];

function client(name) {
  const ws = new WebSocket(URL);
  const c = { name, ws, you: null, room: null, code: null, done: false };
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.t === 'joined') {
      c.you = msg.you;
      c.code = msg.code;
      return;
    }
    if (msg.t === 'sync') {
      c.room = msg.room;
      c.you = msg.you;
      onSync(c, msg);
      return;
    }
    if (msg.t === 'error') {
      if (c.code === null) return;
      console.error(`[${name}] lỗi:`, msg.message);
    }
  });
  c.send = (payload) => ws.send(JSON.stringify(payload));
  return c;
}

let finished = false;
const seen = new Map();

function onSync(c, msg) {
  const game = msg.room.game;
  if (!game || finished) return;

  if (game.status === 'over') {
    if (!finished) {
      finished = true;
      const winner = game.players.find((p) => p.id === game.winner);
      const alive = game.players.map(
        (p) => `${p.name}: ${p.rabbits.filter((r) => r.alive).length} thỏ, xa nhất ô ${Math.max(...p.rabbits.map((r) => r.pos))}`
      );
      console.log('\n=== KẾT THÚC ===');
      console.log(winner ? `Người thắng: ${winner.name}` : 'Không ai thắng');
      console.log(alive.join('\n'));
      console.log(`Số lượt: ${game.turnNo}`);
      console.log('\n10 dòng log cuối:');
      for (const line of game.log.slice(-10)) console.log('  •', line.text);
      setTimeout(() => process.exit(0), 100);
    }
    return;
  }

  const me = game.players.find((p) => p.id === c.you);
  const turnPlayer = game.players[game.turn];
  if (!me || !turnPlayer || turnPlayer.id !== c.you) return;

  const key = `${c.name}:${game.turnNo}:${game.pending ? 'pick' : 'draw'}`;
  if (seen.get(c.name) === key) return;
  seen.set(c.name, key);

  setTimeout(() => {
    if (game.pending) c.send({ t: 'pick', rabbitId: game.pending.validRabbitIds[0] });
    else c.send({ t: 'draw' });
  }, 5);
}

async function main() {
  const a = client(NAMES[0]);
  await new Promise((r) => a.ws.once('open', r));
  a.send({ t: 'create', name: NAMES[0] });

  await waitFor(() => a.code, 3000, 'mã phòng');
  const code = a.code;
  console.log('Phòng:', code);

  const b = client(NAMES[1]);
  await new Promise((r) => b.ws.once('open', r));
  b.send({ t: 'join', code, name: NAMES[1] });

  await waitFor(() => a.room && a.room.players.length === 2, 3000, 'đủ 2 người');
  console.log('Người chơi:', a.room.players.map((p) => `${p.name} (${p.color})`).join(', '));

  a.send({ t: 'start' });
  await waitFor(() => a.room && a.room.status === 'playing', 3000, 'ván bắt đầu');

  const guard = setTimeout(() => {
    console.error('Quá thời gian chờ ván kết thúc');
    process.exit(1);
  }, 20000);
  guard.unref();

  await waitFor(() => finished, 20000, 'ván kết thúc');
}

function waitFor(predicate, timeout, what) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeout) return reject(new Error('Hết giờ chờ: ' + what));
      setTimeout(tick, 30);
    };
    tick();
  });
}

main().catch((err) => {
  console.error('LỖI:', err.message);
  process.exit(1);
});
