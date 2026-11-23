'use strict';

/** Kiểm tra luật phòng: chặn sai lượt, chặn người lạ mở ván mới, chơi lại. */

const WebSocket = require('ws');

const URL = process.env.WS_URL || 'ws://127.0.0.1:4321/ws';

function client() {
  const ws = new WebSocket(URL);
  const c = { ws, last: null, room: null, errors: [], you: null, code: null };
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.t === 'joined') {
      c.you = msg.you;
      c.code = msg.code;
    }
    if (msg.t === 'sync') {
      c.room = msg.room;
      c.you = msg.you;
    }
    if (msg.t === 'error') c.errors.push(msg.message);
    c.last = msg;
  });
  c.send = (p) => ws.send(JSON.stringify(p));
  return c;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 4000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) return false;
    await wait(40);
  }
  return true;
};
const assert = (cond, label) => {
  console.log((cond ? '  ✓ ' : '  ✗ ') + label);
  if (!cond) process.exitCode = 1;
};

(async () => {
  const a = client();
  await new Promise((r) => a.ws.once('open', r));
  a.send({ t: 'create', name: 'An' });
  await waitFor(() => a.room);

  const b = client();
  await new Promise((r) => b.ws.once('open', r));
  b.send({ t: 'join', code: a.code, name: 'Bình' });
  await waitFor(() => a.room && a.room.players.length === 2);

  assert(a.room && a.room.players.length === 2, 'hai người vào cùng phòng');
  assert(a.room.players[0].color !== a.room.players[1].color, 'mỗi người một màu');

  // Gửi nước đi khi chưa bắt đầu
  a.send({ t: 'draw' });
  await wait(150);
  assert(a.errors.some((m) => /chưa chạy/i.test(m)), 'chặn rút bài khi ván chưa bắt đầu');

  // Người thứ hai không được bắt đầu
  b.errors.length = 0;
  b.send({ t: 'start' });
  await wait(150);
  assert(b.errors.some((m) => /chủ phòng/i.test(m)), 'chỉ chủ phòng bắt đầu được');

  a.send({ t: 'start' });
  await waitFor(() => a.room.status === 'playing');
  assert(a.room.status === 'playing', 'ván bắt đầu');

  // Bình đi trước? Không — An (chủ phòng) là người chơi đầu tiên
  b.errors.length = 0;
  b.send({ t: 'draw' });
  await wait(150);
  assert(b.errors.some((m) => /lượt/i.test(m)), 'chặn người ngoài lượt rút bài');

  a.errors.length = 0;
  a.send({ t: 'draw' });
  await waitFor(() => a.room.game && a.room.game.pending);
  const g1 = a.room.game;
  assert(g1.pending, 'người đúng lượt rút được thẻ và phải chọn thỏ');

  // Chọn thỏ không hợp lệ
  a.errors.length = 0;
  a.send({ t: 'pick', rabbitId: 'khong-co' });
  await wait(150);
  assert(a.errors.length > 0, 'chặn chọn thỏ không tồn tại');

  a.send({ t: 'pick', rabbitId: g1.pending.validRabbitIds[0] });
  await waitFor(() => a.room.game.turn === 1);
  assert(a.room.game.turn === 1, 'chuyển lượt sau khi đi');

  // Người thứ ba không được vào khi đang chơi
  const c = client();
  await new Promise((r) => c.ws.once('open', r));
  c.send({ t: 'join', code: a.code, name: 'Cường' });
  await wait(200);
  assert(c.errors.some((m) => /đang chạy/i.test(m)), 'không cho người mới vào giữa ván');

  // Người lạ mở ván mới
  b.errors.length = 0;
  b.send({ t: 'again' });
  await wait(150);
  assert(b.errors.some((m) => /chủ phòng/i.test(m)), 'chỉ chủ phòng mở ván mới');

  a.send({ t: 'again' });
  await waitFor(() => a.room.game && a.room.game.turnNo === 1);
  const g2 = a.room.game;
  assert(a.room.status === 'playing' && g2.turnNo === 1, 'chủ phòng mở được ván mới');
  assert(
    g2.players.every((p) => p.rabbits.every((r) => r.alive && r.pos === 0)),
    'ván mới: thỏ về chuồng hết'
  );

  process.exit(process.exitCode || 0);
})();
