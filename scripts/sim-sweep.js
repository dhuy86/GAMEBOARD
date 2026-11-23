'use strict';

/** Quét tham số để chọn độ khó: node scripts/sim-sweep.js */

const engine = require('../lib/game');
const BASE = JSON.parse(JSON.stringify(engine.CONFIG));

function spread(track, n) {
  // rải bẫy từ ô 3 tới sát đỉnh, tránh ô 1–2 và ô cuối
  const out = [];
  for (let k = 1; k <= n; k++) out.push(Math.round(((track - 1) * k) / (n + 1)) + 1);
  return [...new Set(out.filter((p) => p > 2 && p < track))];
}

function run({ track, traps, openPerState, deck }, games = 300, players = 4) {
  Object.assign(engine.CONFIG, BASE, { track, traps, openPerState, deck: deck || BASE.deck });
  let carrot = 0, last = 0, none = 0, turns = 0;
  for (let i = 0; i < games; i++) {
    const g = engine.createGame(
      Array.from({ length: players }, (_, k) => ({ id: 'p' + k, name: 'P' + k, color: k }))
    );
    let guard = 0;
    while (g.status === 'playing' && guard++ < 600) engine.autoTurn(g);
    turns += g.turnNo;
    if (g.winner === null) none++;
    else if (g.log.some((l) => l.text.includes('cà rốt'))) carrot++;
    else last++;
  }
  return {
    carrot: Math.round((carrot / games) * 100),
    last: Math.round((last / games) * 100),
    none: Math.round((none / games) * 100),
    turns: +(turns / games).toFixed(1),
  };
}

const decks = {
  'chuẩn 7/6/5/6': BASE.deck,
  'nhanh 6/7/7/5': [{ k: 'm', n: 1, count: 6 }, { k: 'm', n: 2, count: 7 }, { k: 'm', n: 3, count: 7 }, { k: 'r', count: 5 }],
};

for (const deckName of Object.keys(decks)) {
  console.log(`\n== bài ${deckName} ==`);
  for (const track of [18, 20, 22, 24]) {
    for (const trapCount of [5, 6, 7]) {
      for (const openPerState of [1, 2]) {
        const traps = spread(track, trapCount);
        const r = run({ track, traps, openPerState, deck: decks[deckName] });
        const mark = r.carrot >= 65 && r.carrot <= 88 ? ' ✓' : '';
        console.log(
          `track ${track} · ${traps.length} bẫy · mở ${openPerState} → ` +
            `cà rốt ${String(r.carrot).padStart(3)}% · thắng cuối ${String(r.last).padStart(3)}% · ` +
            `${String(r.none).padStart(2)}% hoà · ${String(r.turns).padStart(5)} lượt${mark}`
        );
      }
    }
  }
}
