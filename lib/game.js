'use strict';

/**
 * Bẫy Thỏ / Funny Bunny — luật chơi thuần, không phụ thuộc mạng.
 * Mọi hàm nhận `game` và sửa trực tiếp, trả về mảng `events` để client diễn hoạt.
 */

const COLORS = [
  { id: 'red', name: 'Đỏ', hex: '#ef4444', dark: '#b91c1c' },
  { id: 'yellow', name: 'Vàng', hex: '#f59e0b', dark: '#b45309' },
  { id: 'green', name: 'Xanh lá', hex: '#22c55e', dark: '#15803d' },
  { id: 'blue', name: 'Xanh dương', hex: '#3b82f6', dark: '#1d4ed8' },
];

const CONFIG = {
  track: 24,                                   // ô 1..24, ô 24 là đỉnh đồi (cà rốt)
  traps: [4, 7, 10, 13, 15, 18, 21],           // các ô có nắp bẫy
  rotStates: 4,                                // cà rốt có 4 nấc
  openPerState: 1,                             // mỗi nấc mở 1 "khe" trong vòng 4 nắp
  rabbitsPerPlayer: 4,
  deck: [
    { k: 'm', n: 1, count: 6 },
    { k: 'm', n: 2, count: 7 },
    { k: 'm', n: 3, count: 7 },
    { k: 'r', count: 5 },
  ],
};

class GameError extends Error {}

const MAX_LOG = 40;

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Ô `space` có đang mở (thỏ bước vào là rơi) ở nấc xoay `rotation` không? */
function trapOpen(rotation, space) {
  const i = CONFIG.traps.indexOf(space);
  if (i < 0) return false;
  return (i + rotation) % CONFIG.rotStates < CONFIG.openPerState;
}

function openTraps(rotation) {
  return CONFIG.traps.filter((s) => trapOpen(rotation, s));
}

function buildDeck() {
  const cards = [];
  for (const spec of CONFIG.deck) {
    for (let i = 0; i < spec.count; i++) {
      cards.push(spec.k === 'r' ? { k: 'r' } : { k: 'm', n: spec.n });
    }
  }
  return shuffle(cards);
}

function log(game, text) {
  game.log.push({ n: game.turnNo, text });
  if (game.log.length > MAX_LOG) game.log.splice(0, game.log.length - MAX_LOG);
  game.lastLog = text;
}

function createGame(players) {
  const game = {
    status: 'playing',
    turn: 0,
    rot: 0,
    turnNo: 1,
    drawPile: buildDeck(),
    discard: [],
    pending: null,
    winner: null,
    overReason: null,
    log: [],
    lastLog: '',
    players: players.map((p, seat) => ({
      id: p.id,
      name: p.name,
      color: p.color !== undefined ? p.color : seat,
      seat,
      out: false,
      rabbits: Array.from({ length: CONFIG.rabbitsPerPlayer }, (_, r) => ({
        id: 'r' + r,
        no: r + 1,
        pos: 0,
        alive: true,
      })),
    })),
  };
  log(game, `Ván mới: ${game.players.length} người chơi.`);
  log(game, `${game.players[0].name} đi trước.`);
  return game;
}

function currentPlayer(game) {
  return game.players[game.turn];
}

function validRabbits(game, player) {
  const card = game.pending && game.pending.card;
  if (!card || card.k !== 'm') return [];
  return player.rabbits.filter((r) => r.alive && r.pos + card.n <= CONFIG.track);
}

function takeCard(game) {
  if (game.drawPile.length === 0) {
    game.drawPile = shuffle(game.discard);
    game.discard = [];
  }
  if (game.drawPile.length === 0) throw new GameError('Hết bài');
  const card = game.drawPile.pop();
  game.discard.push(card);
  return card;
}

function fall(game, player, rabbit, events) {
  rabbit.alive = false;
  events.push({ type: 'fall', playerId: player.id, rabbitId: rabbit.id, pos: rabbit.pos, no: rabbit.no });
  log(game, `💥 Thỏ ${rabbit.no} của ${player.name} rơi xuống hố ở ô ${rabbit.pos}!`);

  if (player.rabbits.every((r) => !r.alive) && !player.out) {
    player.out = true;
    events.push({ type: 'out', playerId: player.id });
    log(game, `${player.name} hết sạch thỏ — ngồi ngoài xem.`);

    const alive = game.players.filter((p) => !p.out);
    if (alive.length === 0) {
      game.status = 'over';
      game.winner = null;
      game.overReason = 'allout';
      events.push({ type: 'over', winnerId: null, reason: 'allout' });
      log(game, 'Tất cả đều rơi hố. Không ai thắng!');
    } else if (alive.length === 1) {
      game.status = 'over';
      game.winner = alive[0].id;
      game.overReason = 'last';
      events.push({ type: 'over', winnerId: alive[0].id, reason: 'last' });
      log(game, `🏆 ${alive[0].name} là người cuối cùng còn thỏ — thắng!`);
    }
  }
}

function rotate(game, events) {
  const from = game.rot;
  const to = (from + 1) % CONFIG.rotStates;
  const wasOpen = new Set(openTraps(from));
  game.rot = to;
  const nowOpen = openTraps(to);
  const newlyOpen = nowOpen.filter((s) => !wasOpen.has(s));
  const closed = [...wasOpen].filter((s) => !nowOpen.includes(s));

  events.push({ type: 'rotate', from, to, open: nowOpen, newlyOpen, closed });
  log(game, `🥕 Cà rốt xoay — hố mở ở ô ${nowOpen.join(', ')}.`);

  // Thỏ đang đứng trên nắp vừa mở thì rơi.
  for (const p of game.players) {
    for (const rabbit of p.rabbits.slice()) {
      if (rabbit.alive && newlyOpen.includes(rabbit.pos)) fall(game, p, rabbit, events);
    }
  }
}

function endTurn(game, events) {
  if (game.status !== 'playing') return;
  game.pending = null;
  const n = game.players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (game.turn + i) % n;
    if (!game.players[idx].out) {
      game.turn = idx;
      break;
    }
  }
  game.turnNo += 1;
  events.push({ type: 'turn', turn: game.turn, turnNo: game.turnNo });
  log(game, `Lượt của ${game.players[game.turn].name}.`);
}

/** Người chơi hiện tại rút một lá bài. */
function drawTurn(game) {
  if (game.status !== 'playing') throw new GameError('Ván đã kết thúc');
  if (game.pending) throw new GameError('Hãy chọn một chú thỏ trước');

  const events = [];
  const player = currentPlayer(game);
  const card = takeCard(game);
  events.push({ type: 'card', playerId: player.id, card });

  if (card.k === 'r') {
    log(game, `${player.name} rút thẻ XOAY CÀ RỐT.`);
    rotate(game, events);
    endTurn(game, events);
    return events;
  }

  log(game, `${player.name} rút thẻ đi ${card.n} bước.`);
  const valid = player.rabbits.filter((r) => r.alive && r.pos + card.n <= CONFIG.track);

  if (valid.length === 0) {
    log(game, `Không chú thỏ nào đi được ${card.n} bước — mất lượt.`);
    events.push({ type: 'skip', playerId: player.id, card });
    endTurn(game, events);
    return events;
  }

  game.pending = { playerId: player.id, card, validRabbitIds: valid.map((r) => r.id) };
  events.push({
    type: 'pending',
    playerId: player.id,
    card,
    validRabbitIds: game.pending.validRabbitIds,
  });
  return events;
}

/** Người chơi chọn chú thỏ sẽ đi. */
function pickRabbit(game, rabbitId) {
  if (game.status !== 'playing') throw new GameError('Ván đã kết thúc');
  if (!game.pending) throw new GameError('Chưa rút thẻ');
  if (!game.pending.validRabbitIds.includes(rabbitId)) {
    throw new GameError('Chú thỏ này không đi được');
  }

  const player = currentPlayer(game);
  const rabbit = player.rabbits.find((r) => r.id === rabbitId);
  const card = game.pending.card;
  const events = [];

  game.pending = null;
  const from = rabbit.pos;
  rabbit.pos = from + card.n;
  events.push({ type: 'move', playerId: player.id, rabbitId: rabbit.id, from, to: rabbit.pos, card });
  log(game, `${player.name}: thỏ ${rabbit.no} đi ${card.n} bước (ô ${from} → ${rabbit.pos}).`);

  if (rabbit.pos === CONFIG.track) {
    game.status = 'over';
    game.winner = player.id;
    game.overReason = 'carrot';
    events.push({
      type: 'over',
      winnerId: player.id,
      reason: 'carrot',
      playerId: player.id,
      rabbitId: rabbit.id,
      to: rabbit.pos,
    });
    log(game, `🥕 ${player.name} chạm được củ cà rốt — THẮNG!`);
    return events;
  }

  if (trapOpen(game.rot, rabbit.pos)) fall(game, player, rabbit, events);

  endTurn(game, events);
  return events;
}

/** Máy tự đánh thay người chơi đã mất kết nối: rút bài rồi chọn thỏ xa nhất. */
function autoTurn(game) {
  const events = drawTurn(game);
  if (game.pending) {
    const player = currentPlayer(game);
    const valid = validRabbits(game, player);
    valid.sort((a, b) => b.pos - a.pos);
    events.push(...pickRabbit(game, valid[0].id));
  }
  return events;
}

module.exports = {
  COLORS,
  CONFIG,
  GameError,
  createGame,
  currentPlayer,
  drawTurn,
  pickRabbit,
  autoTurn,
  trapOpen,
  openTraps,
  validRabbits,
};
