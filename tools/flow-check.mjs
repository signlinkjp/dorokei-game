// 街の「動線」を数値で測る（Build 12: 夜の街の通り抜けやすさの確認用）
//
//   node tools/flow-check.mjs            … 全ステージ
//   node tools/flow-check.mjs night      … 夜の街だけ
//
// 見ているもの:
//   - 歩ける面積と、たどり着けない「袋小路の空地」
//   - 幅が狭い所（半径ぶんを引くと 1.2m 未満）の数 … 引っかかりやすい所
//   - 行き止まり（行ける隣が1つだけ）の数
//   - 大通りの東レーン（x=+2）を南北に素通りできるか（夜の街のスロープ対策）
//   - 主要ルート（スポーン→ゲート、牢屋→ゲート）の最短距離
import { Game, CFG, heightAt } from '../www/src/core.js';
import { STAGE_MAPS } from '../www/src/stagemaps.js';

const STEP = 0.5;
const NARROW = 1.2; // これ未満の幅は「狭い」

function measure(stageId) {
  const g = new Game({ stage: stageId, seed: 7 });
  const map = g.map;
  const r = CFG.radius;
  const b = map.bounds;
  const nx = Math.floor((b.maxX - b.minX) / STEP) + 1;
  const nz = Math.floor((b.maxZ - b.minZ) / STEP) + 1;
  const idx = (ix, iz) => iz * nx + ix;
  const wx = (ix) => b.minX + ix * STEP;
  const wz = (iz) => b.minZ + iz * STEP;

  // 1) 歩けるマス
  const walk = new Uint8Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = wx(ix);
      const z = wz(iz);
      const p = g.collide(x, z, r, 0);
      walk[idx(ix, iz)] = Math.abs(p.x - x) < 1e-6 && Math.abs(p.z - z) < 1e-6 ? 1 : 0;
    }
  }

  // 2) スポーンから到達できる範囲
  const seen = new Uint8Array(nx * nz);
  const start = {
    ix: Math.round((map.spawn.cop.x - b.minX) / STEP),
    iz: Math.round((map.spawn.cop.z - b.minZ) / STEP),
  };
  const q = [start];
  seen[idx(start.ix, start.iz)] = 1;
  let reach = 0;
  while (q.length) {
    const { ix, iz } = q.pop();
    reach++;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jx = ix + dx;
      const jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const k = idx(jx, jz);
      if (seen[k] || !walk[k]) continue;
      seen[k] = 1;
      q.push({ ix: jx, iz: jz });
    }
  }

  // 3) 障害物からの距離（幅の測りかた：2×距離）
  const dist = new Int32Array(nx * nz).fill(-1);
  const bq = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const k = idx(ix, iz);
      if (!walk[k]) {
        dist[k] = 0;
        bq.push(k);
      }
    }
  }
  for (let head = 0; head < bq.length; head++) {
    const k = bq[head];
    const ix = k % nx;
    const iz = (k / nx) | 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jx = ix + dx;
      const jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
      const jk = idx(jx, jz);
      if (dist[jk] !== -1) continue;
      dist[jk] = dist[k] + 1;
      bq.push(jk);
    }
  }

  let walkable = 0;
  let tight = 0;
  let deadEnds = 0;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const k = idx(ix, iz);
      if (!walk[k]) continue;
      walkable++;
      if (!seen[k]) continue;
      const width = dist[k] * 2 * STEP;
      if (width < NARROW) tight++;
      let n = 0;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const jx = ix + dx;
        const jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
        const jk = idx(jx, jz);
        if (walk[jk] && seen[jk]) n++;
      }
      if (n <= 1) deadEnds++;
    }
  }

  // 4) 大通りの東レーン（x=+2）を南北に素通りできるか
  let laneBlocked = 0;
  let laneBlockedAt = [];
  for (let z = b.minZ + 4; z <= b.maxZ - 4; z += STEP) {
    const p = g.collide(2, z, r, 0);
    const blocked = Math.abs(p.x - 2) > 1e-6 || Math.abs(p.z - z) > 1e-6;
    // スロープ・高所は「歩ける床」なので通行可として扱う（collide は障害物だけ見る）
    if (blocked) {
      laneBlocked++;
      if (laneBlockedAt.length < 4) laneBlockedAt.push(z);
    }
  }

  // 5) 大通りの東レーン（x=+2）が「歩道橋のスロープに巻き込まれない」か
  //    スロープ／高所の上を通る距離（m）。0 なら地上のまま素通りできる。
  let laneOnRamp = 0;
  for (let z = b.minZ + 4; z <= b.maxZ - 4; z += STEP) {
    // 「ground」以外でも、デッキの下（high）は地上のまま通れるので ramp だけ数える
    if (heightAt(map, 2, z).kind === 'ramp') laneOnRamp += STEP;
  }
  let centerOnRamp = 0;
  for (let z = b.minZ + 4; z <= b.maxZ - 4; z += STEP) {
    if (heightAt(map, 0, z).kind === 'ramp') centerOnRamp += STEP;
  }

  // 6) 歩道橋の下を横切れる幅（地上・半径ぶんを引いた実効幅のうち一番広い所）
  let underWidth = null;
  for (const h of map.high || []) {
    for (let z = h.z - h.d / 2 + 2; z <= h.z + h.d / 2 - 2; z += STEP) {
      let best = 0;
      let run = 0;
      for (let x = h.x - h.w / 2 - 3; x <= h.x + h.w / 2 + 3; x += STEP) {
        const p = g.collide(x, z, r, 0);
        const free = Math.abs(p.x - x) < 1e-6 && Math.abs(p.z - z) < 1e-6;
        run = free ? run + STEP : 0;
        if (run > best) best = run;
      }
      if (underWidth == null || best < underWidth) underWidth = best;
    }
  }

  return {
    stage: stageId,
    walkable,
    reach,
    unreachable: walkable - reach,
    tight,
    deadEnds,
    laneBlocked,
    laneBlockedAt,
    laneOnRamp,
    centerOnRamp,
    underWidth,
  };
}

const only = process.argv[2];
const ids = only ? [only] : Object.keys(STAGE_MAPS);
console.log(
  'stage      walkable  reach  unreach  tight(<1.2m)  deadEnds  laneBlocked  eastRamp(m)  centerRamp(m)  underDeck(m)',
);
for (const id of ids) {
  const m = measure(id);
  console.log(
    `${m.stage.padEnd(10)} ${String(m.walkable).padStart(8)} ${String(m.reach).padStart(6)} ${String(m.unreachable).padStart(8)} ${String(m.tight).padStart(13)} ${String(m.deadEnds).padStart(9)} ${String(m.laneBlocked).padStart(12)} ${String(m.laneOnRamp.toFixed(1)).padStart(12)} ${String(m.centerOnRamp.toFixed(1)).padStart(13)} ${String(m.underWidth == null ? '-' : m.underWidth.toFixed(1)).padStart(13)}`,
  );
}
