// CPU 同士の通し対戦で勝敗の偏りを見る（バランス確認用・ビルドには入らない）
//   node tools/balance-sim.mjs [seeds] [players]
import { Game } from '../www/src/core.js';

const seeds = Number(process.argv[2] || 12);
const players = Number(process.argv[3] || 8);
const stage = process.argv[4] || 'city';
let cops = 0;
let thieves = 0;
let timeouts = 0;
const times = [];
for (let i = 0; i < seeds; i++) {
  const cfg = process.env.DASH ? { copDash: Number(process.env.DASH) } : undefined;
  const g = new Game({ seed: 1000 + i * 7, players, stage, autoplay: true, playerRole: 'cop', playerSpy: 'random', cfg });
  let guard = 0;
  while (g.phase === 'playing' && guard++ < 60 * 320) g.step(1 / 60);
  if (g.winner === 'cops') cops++;
  else thieves++;
  if (g.reason.includes('時間切れ')) timeouts++;
  times.push(Math.round(g.t));
}
console.log(
  `${stage} ${players}人 × ${seeds}試合: 警察 ${cops} 勝 / 泥棒 ${thieves} 勝（うち時間切れ ${timeouts}）`,
);
console.log('試合時間(s):', times.join(', '));
