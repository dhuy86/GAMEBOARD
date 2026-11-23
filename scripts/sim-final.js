'use strict';

const engine = require('../lib/game');
const BASE = JSON.parse(JSON.stringify(engine.CONFIG));

const FAST = [
  { k: 'm', n: 1, count: 6 },
  { k: 'm', n: 2, count: 7 },
  { k: 'm', n: 3, count: 7 },
  { k: 'r', count: 5 },
];

function run(cfg, games, players) {
  Object.assign(engine.CONFIG, BASE, cfg);
  let carrot = 0, last = 0, none = 0, turns = 0;
  for (let i = 0; i < games; i++) {
    const g = engine.createGame(Array.from({ length: players }, (_, k) => ({ id: 'p' + k, name: 'P' + k, color: k })));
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

const sets = {
  '24 ô · 8 bẫy đều': [4, 7, 10, 13, 16, 19, 22, 23],
  '24 ô · 7 bẫy': [4, 7, 10, 13, 15, 18, 21],
  '24 ô · 6 bẫy': [4, 8, 11, 15, 18, 22],
  '22 ô · 6 bẫy': [4, 7, 10, 13, 16, 19],
};

for (const [label, traps] of Object.entries(sets)) {
  for (const players of [2, 3, 4]) {
    const r = run({ track: 24, traps, openPerState: 1, deck: FAST }, 500, players);
    console.log(
      `${label.padEnd(20)} ${players}p → cà rốt ${String(r.carrot).padStart(3)}% · thắng cuối ${String(r.last).padStart(3)}% · ` +
        `hoà ${String(r.none).padStart(2)}% · ${String(r.turns).padStart(5)} lượt (${(r.turns / players).toFixed(0)} lượt/người)`
    );
  }
  console.log('');
}
