// 「同じ場所で往復している」本物のバタつきだけを抜き出す（Build 7 の原因調査）
//   SEED=100 node tools/ai-flip-trace.mjs
//   ROLE=thief / MAX=6 で絞り込み
//   調査用に think() の選んだ目標を a.ai.goal に記録した www/src/core-dbg.mjs を使う
//   （本番コードには入れない。node tools/mk-core-dbg.mjs で生成）
import { Game } from '../www/src/core-dbg.mjs';

const SEED = Number(process.env.SEED || 100);
const ROLEF = process.env.ROLE || '';
const MAX = Number(process.env.MAX || 6);
const WINDOW = Number(process.env.WINDOW || 45); // このフレーム数以内の再反転を「往復」とみなす

const g = new Game({
  seed: SEED,
  players: 8,
  autoplay: true,
  spyMode: 'both',
  playerRole: 'auto',
  playerSpy: 'random',
  duration: 200,
});

const DT = 1 / 60;
const trail = new Map();
let printed = 0;
const counts = new Map();

for (let f = 0; f < 60 * 120 && g.phase === 'playing' && printed < MAX; f++) {
  const before = g.agents.map((a) => ({ a, x: a.x, z: a.z, state: a.state }));
  g.step(DT);
  for (const b of before) {
    const a = b.a;
    if (ROLEF && !a.role.toLowerCase().includes(ROLEF)) continue;
    const moved = Math.hypot(a.x - b.x, a.z - b.z);
    const t = trail.get(a.id) || [];
    if (b.state !== 'free' || a.state !== 'free' || a.hidden || moved < 0.06) {
      trail.set(a.id, []);
      continue;
    }
    const dx = (a.x - b.x) / moved;
    const dz = (a.z - b.z) / moved;
    const prev = t[t.length - 1];
    const point = {
      x: a.x,
      z: a.z,
      dx,
      dz,
      f,
      goal: a.ai.goal,
      carry: a.carrying,
      stuck: +a.stuckT.toFixed(2),
      detour: !!a.detour,
      path: a.path ? a.path.length : 0,
      target: a.pathTarget ? `${a.pathTarget.x.toFixed(0)},${a.pathTarget.z.toFixed(0)}` : '-',
      think: a.ai.dbgTarget ? `${a.ai.dbgTarget.x},${a.ai.dbgTarget.z}` : '-',
      wp0: a.path && a.path[0] ? `${a.path[0].x.toFixed(0)},${a.path[0].z.toFixed(0)}` : '-',
      dGoal: a.pathTarget ? +Math.hypot(a.pathTarget.x - a.x, a.pathTarget.z - a.z).toFixed(1) : -1,
      f: a.ai.dbgF || null,
    };
    t.push(point);
    while (t.length > 24) t.shift();
    trail.set(a.id, t);
    if (prev && prev.dx * dx + prev.dz * dz < -0.5) {
      const recent = t.slice(-WINDOW, -1).filter((p, i, arr) => {
        const q = arr[i - 1];
        return q && q.dx * p.dx + q.dz * p.dz < -0.5;
      });
      const key = a.id;
      counts.set(key, (counts.get(key) || 0) + 1);
      if (recent.length >= 1 && printed < MAX) {
        printed++;
        console.log(`\n== ${a.name}(${a.role}) t=${g.t.toFixed(2)} @(${a.x.toFixed(1)},${a.z.toFixed(1)}) 往復${recent.length + 1}回/${(WINDOW / 60).toFixed(2)}s`);
        console.log(`   goal=${point.goal} carry=${a.carrying} target=${point.target} jailed=${g.agents.filter((o) => o.state === 'jailed').length}`);
        console.log(
          '   ' +
            t
              .slice(-10)
              .map((p) => `(${p.x.toFixed(1)},${p.z.toFixed(1)})→(${p.dx.toFixed(2)},${p.dz.toFixed(2)}) think=${p.think} wp=${p.wp0} d=${p.dGoal} ${p.f ? 'F' + JSON.stringify(p.f) : ''}${p.detour ? 'D' : ''}${p.path ? 'P' + p.path : ''}`)
              .join('\n   '),
        );
      }
    }
  }
}
console.log('\n表示件数:', printed, '反転合計:', [...counts.values()].reduce((s, v) => s + v, 0));
