// Build 12 — 実機動画（12-09）からの5点＋追加2点の改修
//
// トモアキさんの依頼:
//   1. キャラを小さく、空間を広く
//   2. 効果音パックから音を実装
//   3. 警察と泥棒を同じ速さに・両方少し上げる・運搬中だけ少し遅く
//   4. 夜の街の動線（歩道橋・茂み・街灯）を走りやすく
//   5. 以前のルール修正案の確認と反映
//   6. 「ドロボウEが泥棒へ寝返り」の表示を分かりやすく
//   7. 夜の街のプレイ動画（歩道橋の昇降口・高架下）を直す
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import {
  Game,
  CFG,
  ROLE,
  heightAt,
  spyRoleLabel,
  looksLabel,
  treasureRequiredFor,
} from '../www/src/core.js';
import { NIGHT, STAGE_MAPS } from '../www/src/stagemaps.js';
import { CAMERA } from '../www/src/camera.js';
import { SFX_NAMES, SAMPLE_FILES } from '../www/src/audio.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const root = new URL('../', import.meta.url);

// ---- 1. サイズ感（キャラを小さく・空間を広く） ------------------------------
test('キャラは ICE WOLF 級の見た目サイズまで縮小し、当たり判定も一緒に縮めた', () => {
  const js = read('www/src/render.js');
  const m = /export const CHAR_SCALE = ([\d.]+);/.exec(js);
  assert.ok(m, 'CHAR_SCALE がない');
  const scale = Number(m[1]);
  assert.ok(scale <= 0.8 && scale >= 0.72, `CHAR_SCALE=${scale}（0.72〜0.8 の範囲で）`);
  // 当たり判定は見た目に合わせて 0.62 → 0.46
  assert.equal(CFG.radius, 0.46);
  assert.ok(CFG.arrestRange > CFG.radius * 2 + 0.9, '確保距離が体の重なりに近すぎる');
});

test('カメラは少しだけ引いて、狭い画面でも街が広く見える', () => {
  assert.ok(CAMERA.distance >= 13.8 && CAMERA.distance <= 15, `distance=${CAMERA.distance}`);
  assert.ok(CAMERA.pitch >= 0.65 && CAMERA.pitch <= 0.7, `pitch=${CAMERA.pitch}`);
  // 感度・可動域は ICE WOLF と同じまま（操作感は変えない）
  assert.equal(CAMERA.orbitSensitivity, 0.0062);
  assert.equal(CAMERA.pitchMax, 0.95);
});

test('街の小物（木・茂み・街灯）もキャラに合わせて控えめにした', () => {
  const js = read('www/src/render.js');
  // 木は 0.8 倍、茂みの玉は半径の 0.6 倍（Build 12）
  assert.match(js, /const sc = \(t\.s \?\? 1\) \* 0\.8;/);
  assert.match(js, /IcosahedronGeometry\(b\.r \* 0\.6, 0\)/);
  assert.match(js, /CylinderGeometry\(0\.1, 0\.14, p\.h, 8\)/);
});

// ---- 2. 効果音（効果音ラボの音源） -----------------------------------------
test('効果音パックの音源を assets に同梱し、必要な場面に割り当ててある', () => {
  const names = Object.keys(SAMPLE_FILES);
  // 依頼にあった場面がそろっている
  for (const key of ['start', 'timeup', 'pickup', 'deliver', 'stealVoice', 'arrest', 'jailVoice', 'expose', 'alarm', 'win', 'decide', 'cancel']) {
    assert.ok(names.includes(key), `${key} の音源がない`);
    assert.ok(SFX_NAMES.includes(key), `${key} が SFX_NAMES にない`);
  }
  for (const [key, [file]] of Object.entries(SAMPLE_FILES)) {
    const path = new URL(`www/${file}`, root);
    assert.ok(existsSync(path), `${key} のファイルがない (${file})`);
    assert.ok(statSync(path).size > 4000, `${key} のファイルが小さすぎる`);
    // iOS 側（cap copy の生成物）にも入っている
    const pub = new URL(`ios/App/App/public/${file}`, root);
    if (existsSync(new URL('ios/App/App/public/index.html', root))) {
      assert.ok(existsSync(pub), `iOS 側に ${file} がない`);
    }
  }
  // 容量は軽く保つ（アプリ全体を重くしない）
  const total = Object.values(SAMPLE_FILES).reduce(
    (sum, [file]) => sum + statSync(new URL(`www/${file}`, root)).size,
    0,
  );
  assert.ok(total < 700 * 1024, `音源が重すぎる (${Math.round(total / 1024)}KB)`);
});

test('音源が読めない環境では合成音で鳴り、音OFFに連動する', () => {
  const js = read('www/src/audio.js');
  // 音源がなければ従来の合成音の switch へ落ちる
  assert.match(js, /if \(this\._playSample\(name\)\) return true;/);
  // 最初のタップで読み込みを始める
  assert.match(js, /this\.loadSamples\(\);/);
  // 出力は sfxBus → master（音量0で消音）にまとまっている
  assert.match(js, /gain\.connect\(this\.sfxBus\)/);
  assert.match(js, /this\.master\.gain\.value = this\.enabled \? this\.volume : 0/);
});

// ---- 3. 移動速度 -----------------------------------------------------------
test('警察と泥棒は同速で、運搬中だけ「ほんの少し」遅い', () => {
  assert.equal(CFG.speed.cop, CFG.speed.thief);
  // Build 11（6.3 / 6.9 / 6.2）より両方アップ
  assert.ok(CFG.speed.cop > 6.9, `基本速度が上がっていない (${CFG.speed.cop})`);
  const gap = CFG.speed.cop - CFG.speed.carry;
  assert.ok(gap > 0.1 && gap < 0.6, `運搬中の減速が「ほんの少し」でない (${gap.toFixed(2)})`);
  // 追跡ダッシュも控えめ（同速になったので）
  assert.ok(CFG.copDash > 1.0 && CFG.copDash <= 1.1, `copDash=${CFG.copDash}`);
});

// ---- 4. 夜の街の動線 -------------------------------------------------------
test('夜の街：スロープを西側へ移し、大通りの東レーンを素通りできる', () => {
  const ramp = NIGHT.ramps[0];
  assert.ok(ramp.x < -2, `スロープが道路の真ん中にある (x=${ramp.x})`);
  // 大通りの東側（x=+2）は地上のまま（スロープに乗らない）
  for (let z = -60; z <= 60; z += 4) {
    assert.equal(heightAt(NIGHT, 2, z).kind !== 'ramp', true, `x=2, z=${z} でスロープに乗る`);
  }
  // スロープの上はちゃんと坂になっている
  assert.equal(heightAt(NIGHT, ramp.x, ramp.z).kind, 'ramp');
});

test('夜の街：歩道橋を短くし、昇り口に光る BRIDGE 看板を立てた', () => {
  const deck = NIGHT.high[0];
  assert.ok(deck.d <= 56, `デッキがまだ長い (${deck.d})`);
  const signs = NIGHT.props.filter((p) => p.kind === 'bridgeSign');
  assert.equal(signs.length, 2);
  const js = read('www/src/render.js');
  assert.match(js, /p\.kind === 'bridgeSign'/);
  assert.match(js, /▲ BRIDGE/);
  // スロープ側（デッキ側）の欄干は開けてある
  assert.equal(NIGHT.ramps.every((r) => r.railSide === -1), true);
  assert.match(js, /if \(r\.railSide != null && side !== r\.railSide\) continue;/);
});

test('夜の街：高架下の視界と明るさを改善（停電も緩和）', () => {
  assert.ok(NIGHT.theme.fogNear >= 70, `fogNear=${NIGHT.theme.fogNear}`);
  assert.ok(NIGHT.theme.fogFar >= 195, `fogFar=${NIGHT.theme.fogFar}`);
  assert.ok(NIGHT.theme.bodyMul >= 0.7, `bodyMul=${NIGHT.theme.bodyMul}`);
  assert.equal(NIGHT.gimmick.blackout.vision, 0.68);
  assert.equal(CFG.blackoutVision, 0.68);
  const js = read('www/src/render.js');
  // デッキ裏のラインライト・天井の明かり
  assert.match(js, /stripMat/);
  assert.match(js, /new THREE\.PointLight\(0xffe0b0/);
  // 夜の茂みは半径も少し小さく
  assert.ok(NIGHT.bushes.every((b) => b.r <= 2.3), '夜の茂みが大きすぎる');
});

test('歩道橋の下ではカメラを天井の下へ潜らせ、床で視界を塞がない', () => {
  const js = read('www/src/render.js');
  assert.match(js, /ceilingAt\(player\)/);
  assert.match(js, /const ceil = this\.ceilingAt\(player\);/);
  assert.match(js, /if \(ceil != null && desired\.y > ceil\) desired\.y = ceil;/);
});

// ---- 5. ルール（以前の修正案の確認） ---------------------------------------
test('過半数・4人戦2vs2・5.5m/0.6秒・10秒拘束は Build 10/11 のまま生きている', () => {
  assert.equal(treasureRequiredFor(5, 'majority'), 3);
  assert.equal(treasureRequiredFor(4, 'majority'), 3);
  assert.equal(treasureRequiredFor(3, 'majority'), 2);
  assert.equal(CFG.exposeRange, 5.5);
  assert.equal(CFG.exposeAfter, 0.6);
  assert.equal(CFG.detainTime, 10);
  assert.equal(CFG.rescueActionCooldown, 3);
  const g = new Game({ chairs: 0, players: 4, seed: 4 });
  assert.equal(g.split.cops, 2);
  assert.equal(g.split.thieves, 2);
});

test('時間切れの理由文が正しい（運ばれていても「守りきった」と出さない）', () => {
  const g = new Game({ seed: 12, players: 8, playerRole: 'cop', playerSpy: 'never' });
  g.treasures[0].state = 'secured';
  g.treasures[1].state = 'secured';
  g.time = 0.01;
  g.step(0.02);
  assert.equal(g.winner, 'cops');
  assert.match(g.reason, /2\/3/);
  assert.match(g.reason, /しか運ばれず/);

  const g2 = new Game({ seed: 12, players: 8, playerRole: 'cop', playerSpy: 'never' });
  g2.time = 0.01;
  g2.step(0.02);
  assert.match(g2.reason, /すべて守りきった/);
});

// ---- 6. スパイ発覚・寝返りの表示 -------------------------------------------
test('スパイ発覚の通知に「正体」と「寝返り先」が入る', () => {
  const g = new Game({ seed: 4, players: 8, playerRole: 'cop', playerSpy: 'never', spyMode: 'both' });
  const spy = g.agents.find((a) => a.role === ROLE.THIEF_SPY);
  assert.ok(spy, '潜入捜査官がいない');
  assert.equal(spyRoleLabel(ROLE.THIEF_SPY), '潜入捜査官');
  assert.equal(spyRoleLabel(ROLE.COP_SPY), '人狼警察');
  assert.equal(looksLabel(ROLE.THIEF_SPY), '泥棒');
  assert.equal(looksLabel(ROLE.COP_SPY), '警察');

  g.expose(spy, g.agents.find((a) => a.looks === 'thief' && a !== spy));
  const exposed = g.events.at(-1);
  assert.equal(exposed.type, 'expose');
  assert.equal(exposed.roleName, '潜入捜査官');
  assert.match(exposed.label, /潜入捜査官/);
  assert.match(exposed.label, /10秒/);

  g.betray(spy);
  const betrayed = g.events.at(-1);
  assert.equal(betrayed.type, 'betray');
  assert.equal(betrayed.fromName, '潜入捜査官');
  assert.equal(betrayed.toName, '泥棒');
  // 「ドロボウE が 泥棒へ寝返り！」だけだと意味が通らない → 正体を添える
  assert.match(betrayed.label, /（潜入捜査官）/);
  assert.match(betrayed.label, /泥棒へ寝返り/);
});

test('バナーの文言（14言語）も正体と寝返り先を受け取る', () => {
  const s = read('www/src/i18n.js');
  assert.match(s, /'banner\.expose': \{\n    ja: '[^']*\{role\}[^']*\{team\}/);
  assert.match(s, /'banner\.betray': \{\n    ja: '[^']*\{from\}[^']*\{to\}/);
  const main = read('www/src/main.js');
  assert.match(main, /replace\('\{role\}', e\.roleName \?\? ''\)/);
  assert.match(main, /replace\('\{from\}', e\.fromName \?\? '\?'\)/);
});

// ---- 7. ステージ全体を壊していない ----------------------------------------
test('全ステージが読み込めて、歩ける床と牢屋・ゲートがある', () => {
  for (const id of Object.keys(STAGE_MAPS)) {
    const g = new Game({ stage: id, seed: 5 });
    assert.equal(g.map.id, id);
    assert.ok(g.map.jail && g.map.gate);
    assert.ok(g.agents.length >= 4);
  }
});
