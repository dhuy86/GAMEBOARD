'use strict';

/** Mô phỏng cân bằng: node scripts/sim.js */

const engine = require('../lib/game');

const BASE = JSON.parse(JSON.stringify(engine.CONFIG));

const cases = [
  { label: 'hiện tại 8 bẫy / 4 mở', traps: [4, 7, 10, 13, 16, 19, 21, 23], openPerState: 2, track: 24 },
  { label: '8 bẫy / 2 mở', traps: [4, 7, 10, 13, 16, 19, 21, 23], openPerState: 1, track: 24 },
  { label: '6 bẫy / 2 mở', traps: [4, 8, 12, 16, 20, 23], openPerState: 1, track: 24 },
  { label: '6 bẫy / 3 mở', traps: [4, 8, 12, 16, 20, 23], openPerState: 2, track: 24 },
  { label: '5 bẫy / 2 mở, track 20', traps: [4, 8, 11, 15, 18], openPerState: 1, track: 20 },
  { label: '6 bẫy / 1 mở', traps: [4, 8, 12, 16, 20, 23], openPerState: null, track: 24 },
];

function runCase(cfg, games, players) {
  Object.assign(engine.CONFIG, BASE, {
    track: cfg.track,
    traps: cfg.traps,
    openPerState: cfg.openPerState ?? 1,
  });

  let carrot = 0;
  let last = 0;
  let none = 0;
  let turns = 0;
  let maxPos = 0;

  for (let i = 0; i < games; i++) {
    const g = engine.createGame(
      Array.from({ length: players }, (_, k) => ({ id: 'p' + k, name: 'P' + k, color: k }))
    );
    let guard = 0;
    while (g.status === 'playing' && guard++ < 500) engine.autoTurn(g);
    turns += g.turnNo;
    maxPos += Math.max(...g.players.flatMap((p) => p.rabbits.map((r) => r.pos)));
    if (g.status === 'over') {
      const ev = g.log.some((l) => l.text.includes('cà rốt'));
      if (ev) carrot++;
      else if (g.winner === null) none++;
      else last++;
    }
  }

  return {
    carrot: ((carrot / games) * 100).toFixed(0) + '%',
    lastStanding: ((last / games) * 100).toFixed(0) + '%',
    noWinner: ((none / games) * 100).toFixed(0) + '%',
    avgTurns: (turns / games).toFixed(1),
    avgMaxPos: (maxPos / games).toFixed(1),
  };
}

for (const players of [2, 4]) {
  console.log(`\n### ${players} người chơi`);
  for (const cfg of cases) {
    const r = runCase(cfg, 400, players);
    console.log(
      `${cfg.label.padEnd(26)} tới cà rốt ${r.carrot.padStart(4)} · thắng cuối ${r.lastStanding.padStart(4)} · ` +
        `không ai ${r.noWinner.padStart(3)} · ${r.avgTurns.padStart(5)} lượt · xa nhất ô ${r.avgMaxPos}`
    );
  }
}
