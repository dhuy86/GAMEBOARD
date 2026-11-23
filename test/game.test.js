'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../lib/game');

const { CONFIG } = engine;

function freshGame(n = 2) {
  return engine.createGame(
    Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, color: i }))
  );
}

/** Gắn cứng lá bài kế tiếp (engine lấy từ cuối mảng). */
function stack(game, card) {
  game.drawPile = [card];
  game.discard = [];
}

test('bộ bài đúng số lượng', () => {
  const total = CONFIG.deck.reduce((sum, c) => sum + c.count, 0);
  assert.equal(total, 25);

  const game = freshGame();
  assert.equal(game.drawPile.length, total);
  const counts = { 1: 0, 2: 0, 3: 0, rot: 0 };
  for (const c of game.drawPile) {
    if (c.k === 'r') counts.rot++;
    else counts[c.n]++;
  }
  assert.deepEqual(counts, { 1: 6, 2: 7, 3: 7, rot: 5 });
});

test('mỗi nắp chỉ mở ở đúng một nấc, nấc nào cũng có hố mở', () => {
  const perTrap = new Map(CONFIG.traps.map((s) => [s, 0]));
  for (let rot = 0; rot < CONFIG.rotStates; rot++) {
    const open = engine.openTraps(rot);
    assert.ok(open.length >= 1, `nấc ${rot} phải có ít nhất 1 hố mở`);
    for (const pos of open) perTrap.set(pos, perTrap.get(pos) + 1);
  }
  for (const [pos, count] of perTrap) assert.equal(count, CONFIG.openPerState, `ô ${pos}`);
  assert.notDeepEqual(engine.openTraps(0), engine.openTraps(1));
  assert.deepEqual(engine.openTraps(0), engine.openTraps(4 % CONFIG.rotStates));
});

test('thỏ xuất phát trong chuồng và có 4 con', () => {
  const game = freshGame(3);
  for (const p of game.players) {
    assert.equal(p.rabbits.length, 4);
    assert.ok(p.rabbits.every((r) => r.pos === 0 && r.alive));
  }
  assert.equal(game.turn, 0);
});

test('rút thẻ đi 1 bước rồi chọn thỏ: thỏ tiến 1 ô, chuyển lượt', () => {
  const game = freshGame();
  stack(game, { k: 'm', n: 1 });
  const events = engine.drawTurn(game);
  assert.equal(events[0].type, 'card');
  assert.equal(game.pending.card.n, 1);

  const pickEvents = engine.pickRabbit(game, 'r0');
  const move = pickEvents.find((e) => e.type === 'move');
  assert.deepEqual({ from: move.from, to: move.to }, { from: 0, to: 1 });
  assert.equal(game.players[0].rabbits[0].pos, 1);
  assert.equal(game.turn, 1);
  assert.equal(game.pending, null);
});

test('không được vượt quá cà rốt — mất lượt nếu không thỏ nào đi được', () => {
  const game = freshGame();
  for (const r of game.players[0].rabbits) r.pos = CONFIG.track - 1; // tất cả ở ô 23
  stack(game, { k: 'm', n: 3 });

  const events = engine.drawTurn(game);
  assert.ok(events.some((e) => e.type === 'skip'));
  assert.equal(game.pending, null);
  assert.ok(game.players[0].rabbits.every((r) => r.pos === CONFIG.track - 1));
  assert.equal(game.turn, 1);
});

test('thỏ bước vào ô đang mở nắp thì rơi xuống hố', () => {
  const game = freshGame();
  const rabbit = game.players[0].rabbits[0];
  const openSpace = engine.openTraps(0)[0];
  rabbit.pos = openSpace - 1;

  stack(game, { k: 'm', n: 1 });
  engine.drawTurn(game);
  const events = engine.pickRabbit(game, rabbit.id);

  const fall = events.find((e) => e.type === 'fall');
  assert.ok(fall, 'phải có sự kiện rơi');
  assert.equal(fall.pos, openSpace);
  assert.equal(rabbit.alive, false);
  assert.equal(game.turn, 1);
});

test('xoay cà rốt làm thỏ đang đứng trên nắp vừa mở bị rơi', () => {
  const game = freshGame();
  const closedTrap = CONFIG.traps.find((s) => !engine.trapOpen(0, s) && engine.trapOpen(1, s));
  assert.ok(closedTrap, 'phải có nắp đóng ở nấc 0 và mở ở nấc 1');

  const rabbit = game.players[0].rabbits[0];
  rabbit.pos = closedTrap;

  stack(game, { k: 'r' });
  const events = engine.drawTurn(game);

  const rot = events.find((e) => e.type === 'rotate');
  assert.equal(rot.from, 0);
  assert.equal(rot.to, 1);
  assert.ok(rot.newlyOpen.includes(closedTrap));

  const fall = events.find((e) => e.type === 'fall');
  assert.ok(fall, 'thỏ phải rơi');
  assert.equal(rabbit.alive, false);
  assert.equal(game.rot, 1);
});

test('thỏ chạm ô 24 là thắng và dừng ván', () => {
  const game = freshGame();
  const rabbit = game.players[0].rabbits[0];
  rabbit.pos = CONFIG.track - 2;

  stack(game, { k: 'm', n: 2 });
  engine.drawTurn(game);
  const events = engine.pickRabbit(game, rabbit.id);

  assert.equal(rabbit.pos, CONFIG.track);
  assert.equal(game.status, 'over');
  assert.equal(game.winner, 'p0');
  assert.equal(game.overReason, 'carrot');
  assert.ok(events.some((e) => e.type === 'over' && e.reason === 'carrot'));
});

test('rơi hết 4 thỏ thì ra khỏi vòng chơi', () => {
  const game = freshGame(3);
  const player = game.players[0];
  for (const r of player.rabbits) r.alive = false;
  const rabbit = player.rabbits[0];
  rabbit.alive = true;
  const openSpace = engine.openTraps(0)[0];
  rabbit.pos = openSpace - 1;

  stack(game, { k: 'm', n: 1 });
  engine.drawTurn(game);
  engine.pickRabbit(game, rabbit.id);

  assert.equal(player.out, true);
  assert.equal(game.turn, 1);
  assert.equal(game.status, 'playing');
});

test('còn một người duy nhất chưa mất hết thỏ thì thắng luôn', () => {
  const game = freshGame(3);
  game.turn = 1;
  game.players[2].out = true;

  const loser = game.players[1];
  const rabbit = loser.rabbits[0];
  loser.rabbits.slice(1).forEach((r) => (r.alive = false));
  const openSpace = engine.openTraps(0)[0];
  rabbit.pos = openSpace - 1;

  stack(game, { k: 'm', n: 1 });
  engine.drawTurn(game);
  engine.pickRabbit(game, rabbit.id);

  assert.equal(loser.out, true);
  assert.equal(game.status, 'over');
  assert.equal(game.winner, game.players[0].id);
});

test('bài hết thì xào lại chồng đã dùng', () => {
  const game = freshGame();
  game.drawPile = [];
  game.discard = [{ k: 'm', n: 1 }, { k: 'm', n: 2 }];
  stack(game, { k: 'm', n: 1 });
  assert.doesNotThrow(() => engine.drawTurn(game));
  assert.equal(game.pending.card.n, 1);
});

test('autoTurn luôn đánh xong một lượt trọn vẹn', () => {
  const game = freshGame(4);
  for (let i = 0; i < 60 && game.status === 'playing'; i++) {
    engine.autoTurn(game);
    if (game.pending) throw new Error('autoTurn bỏ dở lượt');
  }
  assert.ok(['playing', 'over'].includes(game.status));
});
