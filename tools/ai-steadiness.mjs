// CPU キャラの「バタつき（小刻みな反転・その場での震え）」を数値で測る（Build 7）
//   node tools/ai-steadiness.mjs            … 既定 5 シード × 120秒
//   SEEDS=9 SECONDS=180 node tools/ai-steadiness.mjs
//
// 見ているもの（1フレーム 1/60 秒ごとに各キャラの移動ベクトルを記録）
//   flip    … 前フレームと真逆（内積 < -0.5）へ歩いた回数（1分あたり）
//   burst   … 0.75 秒以内に2回以上反転した回数＝同じ場所で往復している「バタつき」
//   freeze  … 自由なのにそのフレームで 2cm も動けなかった割合（壁・押し合いで固まる）
import { Game, ROLE } from '../www/src/core.js';

const SEEDS = Number(process.env.SEEDS || 5);
const SECONDS = Number(process.env.SECONDS || 120);
const DT = 1 / 60;

const label = (r) =>
  r === ROLE.COP ? '警官' : r === ROLE.COP_SPY ? '人狼警察' : r === ROLE.THIEF ? '泥棒' : '潜入捜査官';

function run(seed) {
  const g = new Game({
    seed,
    players: 8,
    autoplay: true,
    spyMode: 'both',
    playerRole: 'auto',
    playerSpy: 'random',
    duration: SECONDS + 40,
  });
  const hist = new Map();
  const stats = new Map();
  const st = (a) => {
    let s = stats.get(a.id);
    if (!s) {
      s = { role: a.role, frames: 0, flips: 0, bursts: 0, freeze: 0 };
      stats.set(a.id, s);
    }
    return s;
  };

  const total = Math.round(SECONDS / DT);
  for (let f = 0; f < total && g.phase === 'playing'; f++) {
    const before = g.agents.map((a) => ({ a, x: a.x, z: a.z, state: a.state }));
    g.step(DT);
    for (const b of before) {
      const a = b.a;
      const s = st(a);
      if (b.state !== 'free' || a.state !== 'free' || a.hidden) {
        hist.set(a.id, []);
        continue;
      }
      s.frames++;
      const moved = Math.hypot(a.x - b.x, a.z - b.z);
      if (moved < 0.06) {
        s.freeze++;
        hist.set(a.id, []);
        continue;
      }
      const dx = (a.x - b.x) / moved;
      const dz = (a.z - b.z) / moved;
      const h = hist.get(a.id) || [];
      const prev = h[h.length - 1];
      if (prev && prev.dx * dx + prev.dz * dz < -0.5) {
        s.flips++;
        if (h.some((p) => p.flipF && f - p.flipF < 45)) s.bursts++;
      }
      h.push({ dx, dz, flipF: prev && prev.dx * dx + prev.dz * dz < -0.5 ? f : 0 });
      while (h.length > 16) h.shift();
      hist.set(a.id, h);
    }
  }
  return { seed, stats: [...stats.values()], winner: g.winner };
}

const agg = new Map();
const results = [];
for (let i = 0; i < SEEDS; i++) {
  const seed = 100 + i * 7;
  results.push(run(seed));
}
for (const r of results) {
  for (const s of r.stats) {
    const key = s.role;
    const a = agg.get(key) || { frames: 0, flips: 0, bursts: 0, freeze: 0, n: 0 };
    a.frames += s.frames;
    a.flips += s.flips;
    a.bursts += s.bursts;
    a.freeze += s.freeze;
    a.n++;
    agg.set(key, a);
  }
}

console.log(`シード ${SEEDS}本 × ${SECONDS}秒（8人・両陣営スパイ・全員CPU）`);
console.log('                                 のべ分数   反転/分  バタつき/分  固まり');
let tot = { frames: 0, flips: 0, bursts: 0, freeze: 0 };
for (const [role, a] of agg) {
  const min = a.frames * DT / 60;
  tot = {
    frames: tot.frames + a.frames,
    flips: tot.flips + a.flips,
    bursts: tot.bursts + a.bursts,
    freeze: tot.freeze + a.freeze,
  };
  console.log(
    `${label(role).padEnd(8)} n=${String(a.n).padStart(2)} ${min.toFixed(1).padStart(9)}分 ` +
      `${(a.flips / Math.max(min, 1e-9)).toFixed(2).padStart(10)} ` +
      `${(a.bursts / Math.max(min, 1e-9)).toFixed(2).padStart(11)} ` +
      `${((a.freeze / Math.max(1, a.frames)) * 100).toFixed(1).padStart(8)}%`,
  );
}
const min = tot.frames * DT / 60;
console.log(
  `合計: 反転 ${(tot.flips / min).toFixed(2)}/分・バタつき ${(tot.bursts / min).toFixed(2)}/分・` +
    `固まり ${((tot.freeze / Math.max(1, tot.frames)) * 100).toFixed(1)}%  （${min.toFixed(1)}分）`,
);
console.log('勝敗:', results.map((r) => `${r.seed}:${r.winner || '時間切れ前'}`).join(' '));
