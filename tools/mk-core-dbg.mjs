// 調査用: www/src/core.js の think() が選んだ目標を a.ai.goal に記録した
// www/src/core-dbg.mjs を作る（本番コードには入れない）
//   node tools/mk-core-dbg.mjs && ROLE=cop node tools/ai-flip-trace.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const lines = readFileSync(new URL('../www/src/core.js', import.meta.url), 'utf8').split('\n');
const out = [];
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  out.push(l);
  const s = l.trim();
  if (s.startsWith('target = ') && s.endsWith(';') && i > 1800) out.push(`    if (a.ai) a.ai.goal = 'L${i + 1}';`);
  if (s === 'if (hidNow) return { mx: 0, mz: 0, act: false };')
    out.push('    if (a.ai) a.ai.dbgTarget = target ? { x: +target.x.toFixed(1), z: +target.z.toFixed(1) } : null;');
  if (s === 'const lastStretch = this.securedCount >= this.cfg.treasureRequired - 1;')
    out.push(
      '      a.ai.dbgF = { spy: 1, t: +a.ai.fleeT.toFixed(2), cop: copNear.agent ? +copNear.dist.toFixed(1) : -1, fx: a.ai.fleeX == null ? 0 : 1, hide: +a.ai.hideCd.toFixed(1), bush: this.bushAt(a, 8) };',
    );
  if (s === "const jailedList = this.agents.filter((o) => o.team === 'thief' && o.state === 'jailed');")
    out.push(
      '      a.ai.dbgF = { t: +a.ai.fleeT.toFixed(2), cop: copNear.agent ? +copNear.dist.toFixed(1) : -1, threat: !!threat, hide: +a.ai.hideCd.toFixed(1), go: a.ai.rescueGo ? 1 : 0, rest: +(a.ai.rescueRest||0).toFixed(1), ct: +a.touchCd.toFixed(1), jg: this.jailGuard ? 1 : 0, nr: this.nearestRescuer(a) ? 1 : 0, jl: this.agents.filter((o) => o.team === \'thief\' && o.state === \'jailed\').length };',
    );
}
writeFileSync(new URL('../www/src/core-dbg.mjs', import.meta.url), out.join('\n'));
console.log('www/src/core-dbg.mjs を作りました（調査用・commit しない）');
